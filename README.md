# Mawaiid

A booking engine that prevents double bookings. It is built to explore Kafka
event streaming and the transactional Outbox pattern.

## What exists today

- A NestJS application with endpoints to create a resource, see when it is busy, and
  book, pay for, confirm, cancel and read a booking and its history. There is no
  authentication, so it accepts connections only from the same machine.
- Booking creation. It holds the time for 15 minutes by default, or until the booking
  starts if that is sooner, and records an event in the outbox table in the same
  transaction.
  - Requests for the same resource take turns, so only one can get a given time.
  - A repeated request with the same idempotency key returns the original booking.
  - An expired hold is released when a new booking needs its time.
- A job that marks the other expired holds every minute, so that each one gets its
  `booking.expired` event. `HOLD_EXPIRY=off` turns it off.
  - One run handles up to 500 holds, longest overdue first.
  - Several instances can run it at the same time, and each hold still gets one event.
  - It checks a hold again once the resource is locked, so it never expires a booking
    that was just confirmed. A busy resource waits for the next run.
  - It returns no money. The next job does.
- A job that finishes what a failed gateway call or a silent client left open, every
  minute. `PAYMENT_RECONCILIATION=off` turns it off.
  - It confirms a hold that was paid in time, even if the client never asks for it. A
    hold paid in its last minute can still expire first, and then gets its money back.
  - It collects the money of confirmed bookings, and returns the money of cancelled and
    expired ones, without any request from the client.
  - While that fails, it tries again after 1 minute, then after longer and longer delays
    of up to an hour. It never gives up money that is owed.
  - If the money can never be collected, it cancels the booking before its start. A
    booking that has started stays, and an error in the log asks for a person once a day.
  - It checks a collected payment once a day until its booking starts. If the money was
    returned outside the application, it saves that, and the booking stays.
  - It logs an error for a person in that case, and once a day when the gateway does not
    know a paid payment, has another amount, or contradicts its saved status. It changes
    nothing then, except that it still tries to return the money of a booking that ended.
  - After a booking has ended, it looks for a late payment every hour on the first day,
    then once a day, for 7 days.
  - One run checks up to 100 payments. Several instances share the work, and a slow
    gateway never keeps a resource locked.
- A fixed price for one booking, saved on each resource.
- An interface that any payment gateway can implement, with a mock that moves no
  money as its only implementation. The mock keeps its payments in a table of its own, so
  it still knows them after a restart, and every instance sees the same ones.
- Paying for a hold, confirming it and cancelling it.
  - Money is reserved first, and collected after the booking is confirmed.
  - A hold that has expired is never confirmed, and its money is returned.
  - If a gateway call fails halfway, repeating the request finishes the work, and so does
    the job above.
  - Each payment saves when it must be checked next: one minute after it is created, and
    one minute after its booking is confirmed, cancelled or expired.
- A publisher that sends the recorded events to Kafka. It runs inside the application
  and looks for new events every second. `OUTBOX_PUBLISHER=off` turns it off.
  - Every event arrives at least once. After a crash it can arrive again, so consumers
    must recognise a repeat by its `eventId`.
  - The events of one resource arrive in order, also when several instances of the
    application run. There is no order between resources.
  - An event that Kafka refuses holds back only the later events of its resource. It is
    tried again after 10 seconds, then after longer and longer delays of up to an hour.
  - While Kafka is down, bookings still work. Their events wait in the database.
- An events module that sends events to Kafka and reads them.
  - It creates the topic `booking-events` when it first connects, with 6 partitions and
    messages kept for 7 days.
  - Events of one resource go to the same partition, so Kafka keeps their order.
  - Kafka has 10 seconds to confirm an event.
- A consumer that keeps a history of each booking, with one row for each event in
  Kafka. `GET /bookings/:id/history` returns it.
  - An event that arrives again adds nothing, and the sequence gives the order, so a
    late event still gets its right place.
  - The position in Kafka is saved only after the row, so a crash loses no event.
  - If the database fails, the same event is tried again. A message that can never be
    saved is logged and skipped.
  - The application starts and takes bookings while Kafka is down.
  - `BOOKING_HISTORY_CONSUMER=off` stops an instance from reading events.
- Accounts and sessions. Anyone can sign up, and every request except sign-up, sign-in and
  availability needs a signed-in user. Bookings have no owner yet, so a signed-in user can
  still see and change every booking, and create resources.
  - Passwords are hashed with scrypt. Only the hash of a session's token is saved.
  - A session ends after a day, and after 8 hours without use.
- A PostgreSQL schema for accounts, sessions, resources, bookings, payments, outbox events
  and booking history. A database constraint rejects overlapping bookings of the same resource.
  Integration tests cover it.
- A scheduled-jobs module that decides when recurring work runs. One job starts
  the publisher every second, one marks expired holds every minute, and one reconciles
  payments every minute. Two run at the start of every hour. One deletes events 7 days
  after they were published, and never an unpublished event. The other deletes sessions
  that have ended.
- A check at startup. The application refuses to start if the database is missing the
  overlap constraint or the constraint that keeps idempotency keys unique.
- A Docker Compose file that runs PostgreSQL, Redis, Kafka and Kafka UI.
- A GitHub Actions workflow that runs the static checks, the build and all tests on
  every pull request.

The application does not use Redis yet.

## Tech stack

| Part | Technology |
| --- | --- |
| API | NestJS 12 on its Node adapter (`node:http`, no Express), TypeScript (strict mode), Zod |
| Database | PostgreSQL 18, Prisma 8 |
| Cache | Redis 8 (runs in Docker, not used yet) |
| Accounts | `@nestjs/authentication` |
| Scheduled jobs | `@nestjs/schedule` |
| Events | Kafka 4.3 in KRaft mode, Confluent's JavaScript client |
| Tests | Jest |

## API

Requests and responses are JSON. Times are ISO 8601 with a UTC offset.

Sign up once, then sign in to get a token. Both requests take the same body. A password
has 15 to 128 characters:

```json
{ "email": "sara@example.com", "password": "correct horse battery" }
```

| Request | What it does |
| --- | --- |
| `POST /auth/sign-up` | Creates a customer account |
| `POST /auth/sign-in` | Returns a `token`, and in `expiresAt` the time it ends at the latest |
| `POST /auth/sign-out` | Ends the token that was used, and no other |
| `GET /auth/me` | Returns the account's `id`, `email` and `role` |

Send the token with every other request, as `Authorization: Bearer <token>`. Only
`GET /resources/:id/availability` works without one.

`POST /resources` takes a `name`, the price of one booking and its currency, and
answers 201 with the new resource. The price is in the currency's smallest unit, so
`10000` is 100.00 SAR. It is the same for a booking of any length.

```json
{ "name": "Court 1", "priceMinor": 10000, "currency": "SAR" }
```

`POST /bookings` needs an `Idempotency-Key` header with a UUID that is new for each
booking. To retry a request, send it again with the same key.

```http
POST /bookings
Authorization: Bearer <token>
Content-Type: application/json
Idempotency-Key: 3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90

{
  "resourceId": "0197a000-0000-7000-8000-00000000000a",
  "startsAt": "2030-01-01T10:00:00+03:00",
  "endsAt": "2030-01-01T11:00:00+03:00"
}
```

The other requests need no body:

| Request | What it does |
| --- | --- |
| `POST /bookings/:id/payments` | Starts a payment for a hold, or returns the one that is already open |
| `POST /bookings/:id/confirm` | Asks the payment gateway whether the customer has paid, then confirms the booking and collects the money |
| `POST /bookings/:id/cancel` | Cancels a hold, or a confirmed booking that has not started, and returns all the money |
| `GET /bookings/:id` | Returns the booking |
| `GET /bookings/:id/history` | Returns what happened to the booking, oldest first |
| `GET /resources/:id/availability?from=&to=` | Returns when the resource is busy, in a window of at most 31 days |

- Confirming and cancelling can be repeated safely.
- A client does not have to confirm. A paid hold is confirmed within about a minute or two
  by the job above, and the request only makes it faster.
- The mock gateway reserves every payment at once, so a hold can be confirmed as soon
  as its payment has started. Every started payment therefore leads to a confirmed
  booking, unless the client cancels or the hold ends first.
- A hold that was not paid in time is shown as `EXPIRED`.
- The history comes from Kafka, so it can be behind the booking, and it is empty until
  the first event arrives. `GET /bookings/:id` always has the current status.
- A hold that has lapsed reads `EXPIRED` at once, but its `booking.expired` event can
  come about a minute later.
- `from` and `to` need a UTC offset, like all times. In a URL, write the `+` of an
  offset as `%2B`, or use `Z`.
- Availability can change a moment later. Only creating the booking decides who gets
  the time.

```json
{
  "success": true,
  "statusCode": 200,
  "data": {
    "resourceId": "0197a000-0000-7000-8000-00000000000a",
    "from": "2030-01-01T00:00:00.000Z",
    "to": "2030-01-02T00:00:00.000Z",
    "busy": [
      { "startsAt": "2030-01-01T07:00:00.000Z", "endsAt": "2030-01-01T08:00:00.000Z" }
    ]
  }
}
```

The history of a booking looks like this:

```json
{
  "success": true,
  "statusCode": 200,
  "data": {
    "bookingId": "01a2d26a-1c14-7dd4-9768-7db104a821b5",
    "events": [
      { "type": "booking.created", "recordedAt": "2027-01-01T18:01:39.017Z" },
      { "type": "booking.confirmed", "recordedAt": "2027-01-01T18:04:12.480Z" }
    ]
  }
}
```

The types are `booking.created`, `booking.confirmed`, `booking.cancelled` and
`booking.expired`. The list is in the order in which things happened. Rely on that order
and not on `recordedAt`, which can differ from it by a moment.

Every answer has the same envelope. A successful one carries `data`:

```json
{
  "success": true,
  "statusCode": 201,
  "data": {
    "id": "01a2d26a-1c14-7dd4-9768-7db104a821b5",
    "resourceId": "0197a000-0000-7000-8000-00000000000a",
    "startsAt": "2030-01-01T07:00:00.000Z",
    "endsAt": "2030-01-01T08:00:00.000Z",
    "status": "PENDING",
    "expiresAt": "2027-01-01T18:16:39.054Z",
    "createdAt": "2027-01-01T18:01:39.017Z"
  }
}
```

A failed one carries `error`, and each `error.code` has its own `details`:

```json
{
  "success": false,
  "statusCode": 409,
  "error": {
    "code": "TIME_TAKEN",
    "message": "The requested time is already taken",
    "details": {
      "resourceId": "0197a000-0000-7000-8000-00000000000a",
      "startsAt": "2030-01-01T07:00:00.000Z",
      "endsAt": "2030-01-01T08:00:00.000Z"
    }
  }
}
```

| Status | When | `error.code` | `error.details` |
| --- | --- | --- | --- |
| 201 | The account, resource, booking or payment was created | | |
| 200 | Any other success. A repeated booking or payment request returns the original in its current state | | |
| 400 | The input is invalid, the start is not in the future, the booking is longer than 24 hours, or the window is longer than 31 days | `INVALID_REQUEST` | `fields`: a list of `field` and `message` |
| 401 | The token is missing, unknown or has ended. The `WWW-Authenticate` header says that a token is needed | `SIGN_IN_REQUIRED` | `null` |
| 401 | The email address or the password is wrong. The answer does not say which | `SIGN_IN_FAILED` | `null` |
| 404 | The resource, booking or route does not exist | `NOT_FOUND` | `type` (`resource`, `booking` or `route`) and `id` |
| 409 | The time is taken | `TIME_TAKEN` | `resourceId`, `startsAt` and `endsAt` |
| 409 | The hold was not paid in time | `HOLD_EXPIRED` | `bookingId` and `expiresAt` |
| 409 | A cancelled booking cannot be paid for or confirmed | `BOOKING_CANCELLED` | `bookingId` |
| 409 | A confirmed booking that has started cannot be cancelled | `BOOKING_STARTED` | `bookingId` and `startsAt` |
| 409 | The booking is not paid, or its payment failed | `PAYMENT_NOT_COMPLETED` | `bookingId` and `paymentStatus`, which is `null` if no payment was started |
| 409 | The email address already has an account | `EMAIL_TAKEN` | `null` |
| 422 | The key was already used for a different request | `IDEMPOTENCY_KEY_REUSED` | `idempotencyKey` |
| 500 | Something unexpected failed. The cause is only logged | `INTERNAL_ERROR` | `null` |
| 503 | The resource is busy, or the payment gateway cannot be reached | `BUSY` | `retryAfterSeconds`, also in the `Retry-After` header |

Any other refusal, such as 413 for a body that is too large, has the code
`REQUEST_REFUSED` and no details.

## Project structure

| Folder | Contents |
| --- | --- |
| `src/core/auth` | The check on every request, sessions and their tokens |
| `src/core/database` | Everything about Prisma: module, service, one schema file per model, migrations |
| `src/core/secrets` | Reads and checks the environment settings |
| `src/modules` | The business modules |
| `src/common` | Code shared by the modules, such as the response envelope |
| `test/integration` | Tests that need the Docker services |

## Run it locally

You need Node.js 24.15 or newer and Docker.

```sh
cp .env.example .env
npm install
docker compose up -d --wait
npm run db:migrate
npm run start:dev
```

The API is at `http://127.0.0.1:3000`. It does not start until the migrations have
been applied. PostgreSQL listens on port 5433, and Kafka UI is at
<http://localhost:8080>. You can change the ports in `.env`. If you change
`POSTGRES_PORT` or `KAFKA_PORT`, also change `DATABASE_URL` or `KAFKA_BROKERS`.

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests against PostgreSQL and Kafka, and of the running application. Needs the Docker services. It recreates a separate `mawaiid_test` database each time |
| `npm run typecheck`, `npm run lint`, `npm run build` | Static checks and build |
| `npm run db:emit` | Compiles the files in `src/core/database/schema` after a schema change |
| `npm run db:plan -- --name <name>` | Writes a migration for a schema change |
| `npm run db:migrate` | Applies migrations |

Always create databases with migrations. `prisma db init` and `prisma db update`
leave out the overlap constraint, and `prisma db verify` does not notice when it
is missing. The application does, and refuses to start.

## Decision log
