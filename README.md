# Mawaiid

A booking engine that prevents double bookings. It is built to explore Kafka
event streaming and the transactional Outbox pattern.

## What exists today

- A NestJS application with two endpoints, `POST /resources` and
  `POST /bookings`. There is no authentication, so it accepts connections only
  from the same machine.
- Booking creation. It holds the time for 15 minutes by default, or until the booking
  starts if that is sooner, and records an event in the outbox table in the same
  transaction.
  - Requests for the same resource take turns, so only one can get a given time.
  - A repeated request with the same idempotency key returns the original booking.
  - An expired hold is released when a new booking needs its time.
- A fixed price for one booking, saved on each resource.
- An interface that any payment gateway can implement, with a mock that moves no
  money as its only implementation.
- The logic to pay for a hold, confirm it and cancel it. It has no endpoints yet, so
  only the tests use it.
  - Money is reserved first, and collected after the booking is confirmed.
  - A hold that has expired is never confirmed, and its money is returned.
- An empty module for events.
- A PostgreSQL schema for resources, bookings, payments and outbox events. A
  database constraint rejects overlapping bookings of the same resource.
  Integration tests cover it.
- A check at startup. The application refuses to start if the database is missing the
  overlap constraint or the constraint that keeps idempotency keys unique.
- A Docker Compose file that runs PostgreSQL, Redis, Kafka and Kafka UI.
- A GitHub Actions workflow that runs the static checks, the build and all tests on
  every pull request.

The application does not connect to Redis or Kafka yet, so recorded events are not
published.

## Tech stack

| Part | Technology |
| --- | --- |
| API | NestJS 12 on its Node adapter (`node:http`, no Express), TypeScript (strict mode), Zod |
| Database | PostgreSQL 18, Prisma 8 |
| Cache | Redis 8 (runs in Docker, not used yet) |
| Events | Kafka 3.9 in KRaft mode, kafkajs (used only by a test so far) |
| Tests | Jest |

## API

Requests and responses are JSON. Times are ISO 8601 with a UTC offset.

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
Content-Type: application/json
Idempotency-Key: 3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90

{
  "resourceId": "0197a000-0000-7000-8000-00000000000a",
  "startsAt": "2030-01-01T10:00:00+03:00",
  "endsAt": "2030-01-01T11:00:00+03:00"
}
```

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

A failed one carries `error`, and each status code has its own `details`:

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
| 201 | The resource or booking was created | | |
| 200 | A booking request was repeated: the original booking in its current state | | |
| 400 | The input is invalid, the start is not in the future, or the booking is longer than 24 hours | `INVALID_REQUEST` | `fields`: a list of `field` and `message` |
| 404 | The resource or route does not exist | `NOT_FOUND` | `type` (`resource` or `route`) and `id` |
| 409 | The time is taken | `TIME_TAKEN` | `resourceId`, `startsAt` and `endsAt` |
| 422 | The key was already used for a different request | `IDEMPOTENCY_KEY_REUSED` | `idempotencyKey` |
| 500 | Something unexpected failed. The cause is only logged | `INTERNAL_ERROR` | `null` |
| 503 | The resource is busy | `BUSY` | `retryAfterSeconds`, also in the `Retry-After` header |

Any other refusal, such as 413 for a body that is too large, has the code
`REQUEST_REFUSED` and no details.

## Project structure

| Folder | Contents |
| --- | --- |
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
