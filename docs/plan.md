# Plan after Step 2

**Built so far:** the workflow of F1, F2, the local connections rule, and F8. This
file schedules the work that comes after Step 2 (booking creation). `README.md`
describes what exists.

Mohamed's review of Steps 1 and 2 on 1 January 2027 produced eight findings. They
keep their numbers here, F1 to F8. The reasons are from that review. The notes on
design changes come from comparing each finding with the code.

Each step still starts with its own plan, which Mohamed approves before any code
is written. The decisions listed here are made then, except two kinds that Mohamed
already gave on 1 January 2027:

- **Decided:** settled.
- **Current direction:** the starting point for that step's plan, which confirms it.

## Schedule

| When | Findings | Changes an existing design? |
| --- | --- | --- |
| Before Step 3 | F1. Automatic tests on every pull request (workflow built, ruleset not changed yet) | No |
| Before Step 3 | F2. Schema check at startup (built) | Small: Step 1 startup |
| Before Step 3, with F2 | Local connections only (built, see the deployment gate) | Small: Step 1 startup |
| Step 3 | F8. Random delay between deadlock retries (built) | Small: Step 2 retries |
| Step 3 | F3. Complete the booking lifecycle | **Yes: Step 2 locking code and error answers** |
| Step 4 | F4. Outbox publisher, safe with several instances, with retention | **Probably: Step 1 outbox table** |
| Step 5 | F7. Background job: mark expired holds | No: completes the approved option C |
| Step 5, required before Step 8 | Background job: payment reconciliation | No: uses the Step 3 lifecycle |
| Step 6, deployment gate | F5. Authentication and ownership | **Yes: Step 2 idempotency keys, and F2** |
| Step 7, deployment gate | F6. Hold-abuse protection | **Yes: Step 2 locking** |
| After Step 7 | Monitoring | Small: answers without the envelope, and possibly the outbox table |
| After monitoring | Load test, first run on a development machine | No, unless the results call for it |
| After the load test | Deployment, then the load test again on the server | Small: how the application is configured and started |
| Step 8, after deployment | Moyasar payment gateway, in test mode | No: Step 3 changed the payment table |

Mohamed set the order of F1 to F6. The places of F7, F8 and the local connections
rule, and the step numbers from 4 to 7, are proposals. Payment reconciliation,
monitoring, the load test, deployment and Step 8 are not findings. Mohamed asked for
them on the same day.

The order after Step 7 is a proposal. Step 8 keeps its number, because other parts of
this plan refer to it, but it comes after deployment: Moyasar's webhook needs a public
address. Until then the live application uses the mock, so it confirms bookings without
any money and must say so.

## Before Step 3

### F1. Automatic tests on every pull request

- **Built:** `.github/workflows/ci.yml` runs on every pull request. Its `checks` job
  runs the type check, lint, format check, build and unit tests. Its `integration`
  job starts PostgreSQL, Redis and Kafka and runs the integration tests.
- **Still to do:** make the existing "protect main" ruleset on GitHub require both
  jobs. Until then, a failed check does not stop a merge.
- **Reason:** every guarantee in this project rests on the tests.
- **Design change:** none.
- **Notes:**
  - The ruleset already requires a pull request for `main`, but no checks. It is a
    GitHub setting, not a file.
  - The ruleset also restricts updates to `main` to administrators, who can always
    bypass all of its rules. Every merge is such a bypass today, so a required check
    would not stop one.
  - No test uses Redis yet. It is included so that later steps can rely on it.
- **Decided:**
  - The workflow starts the services from `docker-compose.yml`, so their versions
    and settings are written once. It leaves out Kafka UI.
  - Both jobs are required, so the type check, lint, format check and build block a
    merge as well as the tests.
  - Once the workflow is green and stable, the administrator bypass is removed from
    the ruleset, so that the required checks bind everyone.
  - No approving review is required. Pull requests are opened from Mohamed's
    account, and GitHub does not let authors approve their own.
  - There is no standing bypass for emergencies. Mohamed can edit the ruleset as
    administrator.
- **Consequence:** the update restriction must be removed together with the bypass.
  If it stays, nobody can merge into `main`. The rules that require a pull request
  and block deletion and force pushes stay.
- **Decision:** whether a branch must be up to date with `main` before it is merged.

### F2. Schema check at startup

- **Built:** before the application opens its port, it looks in `pg_constraint` for the
  exclusion constraint `booking_no_overlap` and the unique constraint
  `booking_idempotency_key_key`. If either is missing, it stops with one error that
  names everything missing.
- **Reason:** Prisma cannot see the exclusion constraint. Before this, only
  documentation and the integration tests protected it, and neither checks the
  database that the application actually connects to.
- **Design change, small:** the application refuses to start on a database without its
  migrations, so migrations must always run before a start.
- **Decided:** the general check is in `src/core/database/`. The bookings module owns
  the two names and runs the check when it starts, so `src/core/` does not know about
  bookings.
- **Limit:** the check compares the table, name and type of each constraint, not its
  full definition. The integration tests cover how the constraints behave.
- **Note:** F5 replaces the idempotency constraint. `REQUIRED_CONSTRAINTS` in the
  bookings module must change with it, or the application will not start.

## Step 3: complete the booking lifecycle

### F8. Random delay between deadlock retries

- **Built:** a transaction that deadlocked waits a random 10 to 100 ms before it is
  tried again. The resource lock and the retries are in `ResourceTransactionService`,
  which everything that changes a booking must use.
- **Reason:** two transactions that deadlocked can otherwise retry in lockstep and
  collide again.
- **Design change, small:** Step 2 retried at once, at most twice. The limit and the
  API stayed the same.
- **Why here:** confirmation and cancellation can reuse the same retry code, so it
  was fixed first.
- **Note:** the wait comes after the failed transaction has ended, so it never holds
  a lock.

### F3. Confirmation, cancellation and reading

- **Built so far:** the schema. Each resource has a fixed price for one booking, and
  the payment table has the gateway's name, its payment id and the statuses
  `PENDING`, `RESERVED`, `COLLECTED`, `RELEASED`, `REFUNDED` and `FAILED`. The gateway
  interface, the mock and the tests that every gateway must pass are also built, and so
  is the logic for paying, confirming and cancelling. The endpoints and the error
  answers are next.
- **Work:**
  - Endpoints to confirm a payment and to cancel a booking. Both take the same
    resource row lock (`FOR NO KEY UPDATE`) as creation.
  - Confirmation refuses a hold that has expired.
  - Endpoints to get one booking and to list the availability of a resource.
  - The interface between bookings and payment gateways, with the mock as its first
    implementation.
- **Reason:** the lock rule was designed in Step 2, but it is not implemented or
  tested for anything except creation.
- **Design change:**
  - **Locking code.** The lock is a private method that takes a resource id, but
    these requests start from a booking id. They must find the resource, lock it,
    and then read the booking again, because it may have changed while they waited.
    Expiry is checked after the lock with the database clock, as in creation.
  - **Error answers.** Each status has one structure, and 409 is fixed to
    `TIME_TAKEN` with the requested times. The direction below gives 409 a second
    structure. The 404 structure also needs the type `booking`.
  - **Expired holds.** Until F7 runs, and between its runs, an expired hold still
    reads `PENDING`. Availability must count its time as free.
- **Decided:** the payments module works with any payment gateway, and adding one does
  not change the booking logic.
- **Proposal for the interface:**
  - Booking logic uses only the interface. It never names a gateway or sees a
    gateway's own statuses, errors or data.
  - Each gateway is one implementation inside the payments module, chosen by a
    setting.
  - It covers what bookings need: start a payment, read its state, collect the money
    and give it back. Not every gateway can reserve an amount first and collect it
    later, so an implementation must say whether it can.
  - A gateway is never called while the resource lock is held. A slow gateway would
    block every booking of that resource.
  - **Timeout (rule in the interface).** Every implementation limits each gateway call
    with a configurable timeout. A call that exceeds it throws
    `PaymentGatewayUnavailableError` and never hangs, because a hanging call would hold
    the client's request open. The mock answers at once, so it needs no timeout.
  - One shared set of tests runs against every implementation, starting with the
    mock.
- **Tests that prove it:** confirmation racing a new booking for the same expired
  hold, confirmation racing cancellation, and confirmation of an expired hold.
- **Current direction:** an expired hold is refused with 409 and its own error code,
  `HOLD_EXPIRED`, not with another status.
  - 409 then has one structure for each `error.code`, so clients tell them apart by
    the code. The error schema tells structures apart by status only and must
    change, and so must the rule in `CLAUDE.md` and `REVIEW.md` that each status has
    its own structure.
- **Decisions:**
  - What the `details` of `HOLD_EXPIRED` contain.
  - The answer when a booking cannot be confirmed or cancelled for another reason,
    such as confirming a cancelled one.
  - What confirms a payment while payments are a mock. The amount comes from the
    resource's price.
  - What happens when a customer pays after the hold has expired. This shapes the
    interface, so it is decided in this step and not in Step 8:
    - **Reserve first (recommended):** reserve the amount, confirm the booking, then
      collect. If the hold has expired, release the amount, so the customer is never
      charged. Collecting can still fail after the booking is confirmed, and that
      case needs a rule. Not every gateway supports this.
    - **Charge, then refund:** works with more gateways, but the customer is charged
      and waits for the money to come back.
  - Which statuses can be cancelled, and what a repeated confirmation or
    cancellation answers.
  - Whether reading one booking shows an expired hold as `PENDING` or `EXPIRED`.
- **Until F5:** anyone who can reach the API and knows a booking id can read,
  confirm or cancel that booking.

## Step 4: outbox publisher

### F4. Safe with several instances, with retention

- **Work:**
  - Publish outbox events to Kafka. From the start, each instance claims its rows
    with `SELECT ... FOR UPDATE SKIP LOCKED` or an equivalent.
  - Delete or archive published events after a defined period.
- **Reason:** several instances must not publish the same rows at the same time, and
  the table must not grow without bound.
- **Design change, probable, to the Step 1 outbox table:**
  - **Order of events.** `created_at` is the time the transaction started, before it
    waited for the resource lock. Events of one resource can therefore have times
    that disagree with the order in which they happened. The index for unpublished
    events uses this column too. The direction below replaces it with a sequence.
  - **Resource.** The table stores the booking id, and the resource id only inside
    the payload. Ordering and partitioning by resource probably need it as a column.
  - **Claiming.** A claim that outlives its transaction needs new columns.
  - **Retention.** Finding old published events may need an index, and archiving
    needs somewhere to put them.
- **Notes:**
  - `SKIP LOCKED` does not keep events in order. Two instances can claim two events
    of one booking and publish the later one first.
  - A crash after publishing and before marking the event publishes it again, so
    consumers must tolerate repeats.
  - Retention never touches an unpublished event.
- **Current direction:**
  - A sequence column that always increases is added to the outbox table, and the
    publisher orders events by it.
  - Order is guaranteed for each resource, not across all resources.
  - The Kafka partition key is `resourceId`.
- **What the direction requires:**
  - Within one resource the sequence matches the real order only while every event is
    recorded under the resource lock. Creation does this, and Steps 3 and 5 must too.
  - Across resources, a lower number can be committed after a higher one. The
    publisher must look for unpublished events, and never continue from the last
    number it saw, or it would miss events.
  - Claiming must keep one resource's events with one instance at a time. An event
    that fails to publish must also hold back the later events of its resource.
  - Events recorded before the column exists need numbers in a sensible order.
- **Decisions:**
  - How an instance claims the events of a resource.
  - Hold the row locks while sending to Kafka, or claim rows for a limited time.
  - Whether an event also stores the id of the request that caused it. Monitoring needs
    it to follow a request into Kafka, and adding it later means another migration.
  - Retention period, and delete or archive.

## Step 5: background job

The job has two duties: marking expired holds (F7) and payment reconciliation.

### F7. Mark expired holds

- **Work:** a job that sets expired holds to `EXPIRED`, even when nobody competes
  for their time.
- **Reason:** creation releases only the expired holds that overlap a new booking.
  Any other expired hold reads `PENDING` forever.
- **Design change:** none. This is the second half of option C, which was approved
  in Step 2.
- **Why here:** it needs the same coordination between instances as the publisher,
  and it must be tested against the confirmation from Step 3.
- **Notes:**
  - The job takes the resource lock and checks the hold again under it, so it cannot
    expire a booking that is being confirmed.
  - It records one `booking.expired` event for each hold.
  - It may need an index on the expiry time of pending bookings.
- **Decision:** how often it runs and how many holds it handles at a time.

### Payment reconciliation

- **Work:**
  1. Go through the payments whose status is not final.
  2. Ask each payment's own gateway for its status, and save the answer through the
     guarded `PaymentsService.saveStatus`.
  3. Finish what is still owed through the existing lifecycle paths: collect the
     payment of a confirmed booking that was never collected, and return money held
     for an expired or cancelled booking.
  4. Log an alert for a mismatch it cannot fix. It never decides one itself.
- **Reason:** Step 3 finishes an interrupted gateway call only when the client repeats
  the request. If nobody does, money stays uncollected or is never returned.
- **Design change:** none.
- **Why here:** it is required before Step 8 handles real money.
- **Note:** the gateway is asked while no resource is locked, as in Step 3.
- **Decisions:**
  - How often it runs and how many payments it handles at a time.
  - Which `COLLECTED` payments it checks. That status is not final, because a refund
    can follow, so checking all of them would repeat every past payment in each run.
  - What it does with a hold that is paid and still valid but was never confirmed.

## Deployment gate

**Decided:**

- **No internet exposure until F5 and F6 are done.** This covers every kind of public
  access, including a temporary tunnel to a development machine. The hosting provider
  does not matter to this rule.
- **No exposure to the local network either, until F5 exists.** The API binds to
  `127.0.0.1` only, as the next section describes.

### Local connections only

- **Built:** the application listens on `127.0.0.1` only. The address is fixed in the
  code. An integration test starts the application and checks that no other address
  of the machine accepts connections.
- **Reason:** there is no authentication, so other devices must not reach the API.
- **Design change, small:** the address the application listens on at startup.
- **Note:** a container that listens only on its own `127.0.0.1` cannot be reached
  through a published port. The proposal is that F5 makes the address a setting,
  with `127.0.0.1` as its default.

### Step 6, F5. Authentication and ownership

- **Work:** bookings belong to an authenticated user, idempotency keys are scoped to
  the user, and creating resources is restricted.
- **Reason:** until this exists, the API is open to anyone.
- **Design change, the largest to Step 2:**
  - Bookings have no owner column. Adding one needs a rule for existing bookings.
  - The key is unique across all bookings. It becomes unique for each user, which
    replaces `booking_idempotency_key_key`, the lookup of repeated requests and the
    handling of that database error. **The startup check from F2 must change in the
    same step.**
  - The Step 3 endpoints need ownership checks.
  - Step 8 adds an endpoint that a payment gateway calls without a user.
  - 401 and 403 need their own error structures.
- **Decisions:**
  - How users sign in.
  - Who may create resources.
  - Whether another user's booking answers 403 or 404.
  - What happens to bookings made without an owner.

### Step 7, F6. Hold-abuse protection

- **Work:** rate limiting on `POST /bookings` and `POST /resources`, and a cap on the
  unpaid holds that one client has at the same time. Creating a resource makes no
  hold, so the cap applies to bookings only.
- **Reason:** otherwise anyone can lock up a resource's availability with free
  15-minute holds.
- **Design change, to Step 2 locking:** the resource lock does not cover one client
  booking different resources at the same time. Each request could count the holds
  before the other is saved, and both could pass the cap. Creation needs a second
  lock for the client, or an equivalent. Every request must take the two locks in
  the same order, or they can deadlock.
- **Notes:**
  - It comes after F5, which says who the client is.
  - An expired hold that still reads `PENDING` does not count toward the cap.
  - A repeated request that returns its original booking does not count as a new
    hold.
  - 429 needs its own error structure.
- **Decisions:**
  - The limits and the cap.
  - Whether the rate limiter uses Redis, which would be its first use in the
    application, and what happens when Redis is down.

## Monitoring

- **Work:**
  - A health endpoint that says whether the application runs and can serve requests.
  - Metrics for what can go wrong without an error: how long requests wait for a
    resource, how often they end as busy, the age of the oldest unpublished event, the
    age of the oldest payment that is not finished, and holds that are overdue to expire.
  - Request tracing, so that everything one request caused can be found.
- **Reason:** deploying without a health check and without seeing stuck payments is
  deploying blind. Monitoring is also one of the project's learning goals.
- **Why here:** it is required before deployment. It also shows what limits the speed
  in the load test. The publisher and the background job that it watches exist by then.
- **Design change, small:**
  - Metrics tools expect their own text format, so a metrics endpoint cannot use the
    answer envelope. That rule needs a written exception.
  - Following a request into Kafka needs its id in the outbox. Step 4 decides this.
- **Notes:**
  - The health endpoint is called without a user, so F5 and the rate limit of F6 must
    leave room for it.
  - Metrics are never public. They show how the business runs.
  - Kafka being down must not make the application count as unhealthy. Bookings still
    work, and the outbox keeps the events until Kafka is back.
  - Logs and metrics never contain secrets or payment data.
- **Decided:** Grafana shows the dashboards.
- **Decisions:**
  - What feeds Grafana. It only displays data, so the metrics need a store, such as
    Prometheus. Logs and traces each need their own if they are shown there too.
  - Tracing: one id for each request in every log line, which is simple, or
    OpenTelemetry, which also shows where the time went but adds a system to run.
  - Where Grafana and its stores run: on the same server, which uses its memory and
    fails with it, or as a hosted service, which needs an account. The server is small
    and will also run PostgreSQL, Redis and Kafka, so memory is measured first.
  - Which problems send an alert, and how it reaches Mohamed.

## Load test

- **Work:** a repeatable test that sends many simultaneous bookings, first for one
  resource and then across different resources. It reports response times, requests
  per second and refusals. After each run it checks that no bookings overlap.
- **Reason:** the current tests prove that the results are correct, not that they come
  quickly.
- **Why here:** authentication and the limits of Step 7 add work to every booking, so
  earlier numbers would be out of date. It runs again on the server after deployment,
  because numbers from a development machine do not represent it.
- **Design change:** none planned. Requests for one resource take turns by design, so
  that case is expected to be the slower one. If it is too slow, the lock from Step 2 is
  discussed again with these numbers.
- **Notes:**
  - The rate limit and the cap of Step 7 would refuse most of the test. It needs many
    test users or its own settings, never a switch that turns protection off in the
    live application.
  - It uses the mock gateway only, never Moyasar.
  - On the server it runs from another machine, or it competes with the application
    for the processor. It runs before the live link is shared, with its own data.
  - Each result is recorded with the machine, the settings and the commit.
  - It does not run on pull requests. Shared runners give unsteady numbers.
- **Decisions:**
  - The tool.
  - The target numbers, which are set before the first run.

## Deployment

- **Work:**
  1. Package the application, and write the production setup for it and its services.
  2. Put it on the server behind HTTPS.
  3. Run the load test again there.
  4. Complete `README.md` with the live link, an architecture diagram and the load test
     result.
- **Reason:** a live link, a README that explains the design and a measured number are
  the project's finish line.
- **Requires:** F5, F6 and monitoring. It also needs the server, which does not exist
  yet. The steps before this one do not wait for it.
- **Design change, small:** the listening address becomes a setting, as proposed for F5.
  Migrations run before each start, because the application refuses to start without
  them.
- **Notes:**
  - Only the HTTPS port is public. PostgreSQL, Redis, Kafka, Kafka UI, metrics and the
    application's own port are not. If Grafana runs on the server, it is not either.
  - `docker-compose.yml` and `.env.example` are for development. The server gets its own
    passwords, which never enter the repository.
  - The live application uses the mock until Step 8, so it says that it is a
    demonstration and that no payment is real.
  - The README changes only after the live link works, because it describes only what
    exists.
- **Decisions:**
  - The domain name.
  - Deploy by hand, or from GitHub after a merge. The second needs access to the server
    stored in GitHub.
  - Backups: how often, where they are kept, and a test that restores one.
  - How to go back to the previous version, including after a migration.

## Step 8: Moyasar payment gateway

- **Work:** a Moyasar implementation of the interface from Step 3, in test mode with
  Mohamed's sandbox account. The mock stays for the automated tests.
- **Reason:** the project includes real payments through Moyasar, and a second
  implementation shows that the interface does not depend on one gateway.
- **Why here:** Moyasar reports payments by calling an address that it can reach from
  the internet (a webhook). Deployment provides that address, after F5 and F6 are done.
  This puts Step 8 after the project's finish line, so the live link does not wait for
  Moyasar.
- **Alternative:** build everything except the webhook before deployment, with
  reconciliation asking Moyasar for each payment's state, and add the webhook after.
  Real test payments then come earlier, but the step is split in two.
- **Requires:** payment reconciliation from Step 5, before this step handles real
  money.
- **Design change:** none expected to the payment table. Step 3 added the gateway's
  name, its payment id, and statuses for amounts that are reserved, released or
  refunded.
- **Notes:**
  - **Setting.** `PAYMENT_GATEWAY` is `mock` by default, which confirms bookings without
    any money. Real payments need the setting to have no default, so that a missing
    line can never choose the mock.
  - **Keys.** They are kept only in the local `.env` and read through
    `src/core/secrets/`. They are never committed, logged or sent in a chat.
  - **Timeout.** The HTTP client gets an explicit timeout, a setting in
    `src/core/secrets/` with a sensible default. It covers the whole call, including
    reading the answer, and throws `PaymentGatewayUnavailableError` when exceeded. The
    shared tests check this when `neverAnswers` is supplied, so Moyasar's must supply it.
  - **Card data.** The customer's device sends it directly to Moyasar. It must never
    pass through this API.
  - **Live payments** are not part of this step. They need their own decision.
  - **Webhook.** Moyasar calls it without a user, so F5 must leave room for an
    endpoint that checks the webhook's secret instead. The same event can arrive more
    than once. The amount, currency and state are checked with Moyasar before a
    booking is confirmed.
  - **Lost webhooks.** Moyasar retries a failed delivery 5 times and then drops it.
    Payment reconciliation from Step 5 finds the payments that stay open and asks
    Moyasar for their state.
  - **Reserved amounts.** On Mada cards they must be collected or released within 14
    days. A hold lasts minutes, so this matters only if collecting or releasing fails.
- **Decisions:**
  - How customers pay: which payment methods, and which Moyasar form or page.
  - Whether the reconciliation interval from Step 5 suits Moyasar.
- **Sources**, read on 1 January 2027 and to be checked again when the step is planned:
  [payment operations](https://docs.moyasar.com/guides/payment-operations) and
  [webhooks](https://docs.moyasar.com/api/other/webhooks/webhook-reference).

## Not scheduled yet

This was planned earlier, and the review did not place it:

- The Kafka consumer that handles repeated events safely. Without it, the live
  application publishes events that nothing reads. Whether it belongs before the finish
  line is a decision for Mohamed.
