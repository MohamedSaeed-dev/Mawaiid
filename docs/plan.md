# Plan after Step 2

**Built so far:** the workflow of F1, F2, the local connections rule, Step 3 (F8 and
F3), Step 4 (F4), Step 5 (F7 and payment reconciliation) and the accounts of Step 6
(F5). This file schedules the work that comes after Step 2 (booking creation).
`README.md` describes what exists.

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
| Step 3 | F3. Complete the booking lifecycle (built) | **Yes: Step 2 locking code and error answers** |
| Step 4 | F4. Outbox publisher, safe with several instances, with retention (built) | **Yes: Step 1 outbox table** |
| Step 5 | F7. Background job: mark expired holds (built) | No: completes the approved option C |
| Step 5, required before Step 8 | Background job: payment reconciliation (built) | Small: two payment columns, and the Step 3 promise about confirming |
| Step 6, deployment gate | F5. Authentication and ownership (part 1 of 5 built) | **Yes: Step 2 idempotency keys, and F2** |
| Step 7, deployment gate | F6. Hold-abuse protection, and limits on sign-in and sign-up | **Yes: Step 2 locking** |
| After Step 7 | Monitoring | Small: answers without the envelope, and a request id in the outbox table |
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
  `bookings_idempotency_key_key`. If either is missing, it stops with one error that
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

- **Built:** endpoints to pay for, confirm, cancel and read a booking, and to list when
  a resource is busy. `README.md` describes them.
- **Reason:** the lock rule was designed in Step 2, but it was not implemented or
  tested for anything except creation.
- **Design change:** the lock moved out of booking creation, and 409 has one structure
  for each `error.code` instead of one for the status.
- **Decided** on 1 January 2027:
  1. The amount is reserved first and collected after the booking is confirmed. A
     customer who pays too late is never charged.
  2. If collecting fails for a moment, the booking stays and a repeated confirmation
     tries again. If the gateway refuses for good, the booking is cancelled. Since Step 5,
     a job tries again too, and a booking that has started stays, with an alert.
  3. Paying takes two requests, start a payment and confirm. The server asks the
     gateway whether the money is there. Since Step 5, a job confirms a paid hold if the
     client does not.
  4. The price is fixed for each booking and saved on the resource.
  5. Holds can be cancelled, and confirmed bookings until they start, with a full
     refund.
  6. Refused requests answer 409 with one code for each reason.
  7. A hold that has lapsed is shown as `EXPIRED` everywhere, even before its row
     changes.
  8. Availability returns only busy periods, in a window of at most 31 days.
  9. A payment keeps its gateway's name and its id there.
  10. A hold ends when its booking starts.
- **Rules for payment gateways:**
  - The payments module works with any gateway, and adding one does not change the
    booking logic. Booking logic never names a gateway or sees its own statuses,
    errors or data.
  - Each gateway is one implementation inside the payments module, chosen by a
    setting. One shared set of tests runs against every implementation.
  - A gateway is never called while the resource lock is held. A slow gateway would
    block every booking of that resource.
  - **Timeout (rule in the interface).** Every implementation limits each gateway call
    with a configurable timeout. A call that exceeds it throws
    `PaymentGatewayUnavailableError` and never hangs, because a hanging call would hold
    the client's request open. The mock answers at once, so it needs no timeout.
- **Limit that Step 5 removed:** if a gateway call failed and the client never repeated
  its request, the money stayed uncollected or was not returned.
- **Until F5:** anyone who can reach the API and knows a booking id can read,
  confirm or cancel that booking.

## Step 4: outbox publisher

### F4. Safe with several instances, with retention

- **Built:** outbox events are sent to Kafka in order for each resource, with any number
  of application instances. Published events are deleted after 7 days. A consumer keeps
  the history of each booking, and `GET /bookings/:id/history` returns it. `README.md`
  describes them.
- **Reason:** several instances must not publish the same rows at the same time, and
  the table must not grow without bound.
- **Design change, to the Step 1 outbox table:** it has a sequence number, the resource,
  and the attempts and next attempt time of an event that Kafka refused. `created_at`
  did not give a safe order, because it is the time the transaction started, before it
  waited for the resource lock.
- **Decided** on 1 January 2027:
  1. An instance locks the first unpublished event of each resource, and skips
     resources that another instance holds.
  2. It keeps those row locks while it sends. Each send has a limit of 10 seconds, and a
     round starts no new send after 10 seconds, so the locks last about 20 seconds at
     most, plus the time to connect. They are on outbox rows only, so a slow Kafka never
     delays a booking.
  3. An event that Kafka refuses holds back only its own resource, and is retried with
     growing delays, from 10 seconds to an hour.
  4. Confluent's client replaces kafkajs.
  5. Kafka moves from 3.9.2 to 4.3.2.
  6. All booking events use one topic, `booking-events`, with 6 partitions.
  7. The publisher runs inside the API process. The scheduled-jobs module starts it every
     second.
  8. Published events are deleted after 7 days, by a job that runs every hour. They are
     not archived.
  9. An event does not store a request id yet. Monitoring adds it.
  10. The consumer was built in this step, because otherwise nothing would read the
      events.
- **Found while building:** on a new topic, Kafka's client can report success for an
  event that Kafka never stored. This happened in 3 of 228 test runs. Two things protect
  against it:
  - A confirmation that does not say where the event was stored counts as a failure, so
    the event is sent again.
  - The producer sends one request at a time. No run of 543 lost an event this way. It
    is slower, at about 660 events per second instead of 870.
- **Promise to consumers:**
  - Every event arrives at least once.
  - The first arrivals of one resource's events are in order. There is no order across
    resources.
  - A repeat can arrive late, even after newer events. The event id shows that it is
    one.
- **Rules for later steps:**
  - Record every event while the resource is locked. Otherwise its sequence number does
    not match the real order. Step 5 must do this too.
  - Recurring work is a job in the scheduled-jobs module, never a timer of its own. Every
    instance runs every job, so the work must be safe with several instances.
  - Never continue from the last sequence number seen. Across resources, a lower number
    can be committed after a higher one.
- **Known limits:**
  - The history can be behind the booking. Bookings whose events Kafka no longer had
    when the consumer first ran have an incomplete one.
  - Events say nothing about a user, because bookings have no owner yet. Step 6 decides
    what they may say.
- **Until F5:** anyone who can reach the API and knows a booking id can read its history.

## Step 5: background job

**Built:** two scheduled jobs. One marks expired holds (F7), and one reconciles payments.
`README.md` describes them.

**Decided** on 2 January 2027:

1. Collected payments are checked until any refund that is owed is done. Those of
   confirmed bookings are checked once a day until the booking starts. A refund found
   this way is saved and logged as an alert, and the booking stays.
2. The job confirms a hold that is paid and still valid. This changes a promise of
   Step 3: the client's confirmation becomes the fast path, not the only one. With the
   mock, every started payment leads to a confirmed booking unless the client cancels.
3. An unpaid payment whose booking has ended is checked for 7 days, every hour on the
   first day and then once a day. It then stays `PENDING`, because `FAILED` is final and
   would hide money that arrives later.
4. If the money of a confirmed booking can never be collected, the booking is cancelled
   before its start. After the start it stays, and an alert is logged.
5. Payments get `next_check_at` and `check_attempts`. An instance claims a payment by
   moving its next check 5 minutes ahead, and never keeps the row locked while it asks
   the gateway. It saves the next check only if nobody changed that time since its claim.
6. Both jobs run every minute. One run handles up to 500 holds or 100 payments, and
   starts nothing new after 50 seconds.
7. The mock gateway saves its payments in a PostgreSQL table, `mock_payments`, which its
   migration fills from the payments that exist. In memory it forgets them after a
   restart, and a second instance never knows them. The mock reserves a payment when it
   starts, so the migration copies a started payment that is still `PENDING` as
   `RESERVED`.

**Build order**, one pull request each. Before part 2, a pull request of its own gave the
five existing tables plural names (built).

1. Expired holds (built).
2. The mock gateway's table (built).
3. Payment checks: the new columns, claiming, and a read that always asks the gateway
   (built). Creating a payment or changing its booking sets its next check. Part 4 adds the
   other next check times, together with the job that uses them.
   `@@index([bookingId])` is written in the `Payment` model too. Prisma already created
   that index with the foreign key, so the line makes it visible and changes no table.
4. Money that is owed: the reconciliation job, with growing delays and decision 4 (built).
   The 7 days of decision 3 start when the booking ended.
5. Paid holds (decision 2), the daily check (decision 1) and the alerts (built).
   - An alert is an error in the log with the payment, the booking and the reason. It
     repeats once a day until the payment is final.
   - After a mismatch the job confirms and collects nothing. It still tries to return the
     money of a booking that has ended, once a day if the gateway refuses.
6. A test of the whole path, and the remaining documents (built). Two instances run every
   job with Kafka, and the client sends only HTTP requests.

### F7. Mark expired holds

- **Built:** a job sets expired holds to `EXPIRED` every minute, even when nobody
  competes for their time, and records one `booking.expired` event for each.
- **Reason:** creation releases only the expired holds that overlap a new booking.
  Any other one stayed `PENDING` in the database forever and had no event.
- **Design change:** none. This is the second half of option C, which was approved
  in Step 2.
- **Why here:** it needs the same coordination between instances as the publisher,
  and it must be tested against the confirmation from Step 3.
- **Notes:**
  - The job takes the resource lock and checks the hold again under it, so it cannot
    expire a booking that is being confirmed.
  - Creating a booking, the Step 3 requests and the job all expire a hold through the
    same code.
  - An index on the expiry time of pending bookings finds the overdue holds.
  - The job returns no money. Reconciliation does that.

### Payment reconciliation

- **Built:** a job asks each payment's own gateway for its status when a check is due.
  It confirms paid holds, collects the money of confirmed bookings, and returns the
  money of bookings that have ended.
- **Reason:** Step 3 finished an interrupted gateway call only when the client repeated
  the request. If nobody did, money stayed uncollected or was never returned.
- **Design change:** two columns in the payment table (decision 5), and decision 2
  changes the Step 3 promise.
- **Why here:** it is required before Step 8 handles real money.
- **Rules for later steps:**
  - Ask a gateway only while neither the resource nor the payment row is locked.
  - Everything that changes a booking's status sets the next check of its payments in the
    same transaction.
  - A mismatch that the job cannot fix is an alert. The job never decides one itself.
- **Known limits:**
  - An alert is only a line in the log. Monitoring sends it to someone.
  - There is no tool for settling an alert. Until one is planned, it means changing the
    database directly.
  - A payment made more than 7 days after its booking ended is not noticed by itself.
    A repeated confirmation or cancellation still finds it.
  - A hold paid in its last minute can expire before the job sees the payment. The money
    is then returned.
  - With a hold of only a minute or two, the job is often too late to confirm it.

## Deployment gate

**Decided:**

- **No internet exposure until F5 and F6 are done.** This covers every kind of public
  access, including a temporary tunnel to a development machine. The hosting provider
  does not matter to this rule.
- **No exposure to the local network either, until the deployment step.** The API binds to
  `127.0.0.1` only, as the next section describes.

### Local connections only

- **Built:** the application listens on `127.0.0.1` only. The address is fixed in the
  code. An integration test starts the application and checks that no other address
  of the machine accepts connections.
- **Reason:** there is no authentication, so other devices must not reach the API.
- **Design change, small:** the address the application listens on at startup.
- **Note:** a container that listens only on its own `127.0.0.1` cannot be reached
  through a published port. The deployment step makes the address a setting (decision 9
  of Step 6), so that no setting can open the API before Step 7 is done.

### Step 6, F5. Authentication and ownership

- **Work:** bookings belong to an authenticated user, idempotency keys are scoped to
  the user, and only admins create resources.
- **Reason:** until this exists, the API is open to anyone.
- **Design change, the largest to Step 2:**
  - Every booking gets an owner, `user_id`.
  - The key is unique across all bookings. It becomes unique for each user, which
    replaces `bookings_idempotency_key_key`. `REQUIRED_CONSTRAINTS`, the lookup of
    repeated requests and the handling of that database error change in the same pull
    request, or the application does not start.
  - The Step 3 endpoints get ownership checks. The jobs do not.
- **Decided** on 2 January 2027:
  1. Users sign in with an email address and a password, through NestJS's own package
     `@nestjs/authentication`. Its version is pinned exactly.
  2. A signed-in client sends a random token in the `Authorization` header. Only the
     token's hash is saved. A session ends after 1 day, and after 8 hours without use.
     The package's defaults are 7 days and 1 day.
  3. Anyone can create an account.
  4. Only admins create resources. A command on the server makes an account an admin. It
     takes the account's id and never the email address, because addresses are not
     verified.
  5. Another user's booking answers 404, the same as a booking that does not exist.
  6. Bookings made before this step go to one placeholder account that cannot sign in.
  7. Events say nothing about the user yet, and never contain the email address.
  8. Every request needs a signed-in user, except sign-up, sign-in and availability.
  9. The application listens on `127.0.0.1` only, until the deployment step.
  10. The package hashes passwords with scrypt at N=2^14, r=8 and p=5, which needs 16 MiB
      for each. Passwords have 15 to 128 characters.
- **Hard gate, passed:** the package was to be used only if its own storage tests passed on
  PostgreSQL, without weakening one of its defaults and without security code of our own
  around it. Otherwise our own code would have replaced it, with the same design.
  - Its seven session tests pass, including the three with simultaneous requests.
  - A token is 256 bits from Node's cryptographic random generator. A test fails if a
    later version of the package changes that.
- **Build order**, one pull request each:
  1. Accounts: the package, the `users` and `sessions` tables, password hashing and the
     hourly cleanup (built). Nothing changes for clients. The package's check on every
     request stays off until part 2, because nobody can sign in before.
  2. Signing in: the `/auth` requests, the check on every request, and the 401, 403 and
     409 answers.
  3. Ownership: the owner of each booking, and keys for each user.
  4. Admins: only they create resources, and the command that makes one.
  5. Finish: the list of who may call each route, the whole-path test with two users, and
     the remaining documents.

  Parts 3 and 4 can be built at the same time, after part 2.
- **Not planned yet:** deleting an account, a list of my bookings, and tools for admins to
  manage bookings. Verifying addresses and resetting a password are entry conditions for
  live payments, in Step 8.

### Step 7, F6. Hold-abuse protection

- **Work:**
  - Rate limiting on `POST /bookings` and `POST /resources`, and a cap on the unpaid
    holds that one client has at the same time. Creating a resource makes no hold, so the
    cap applies to bookings only.
  - Limits on sign-in and sign-up (decided on 2 January 2027).
- **Reason:** otherwise anyone can lock up a resource's availability with free
  15-minute holds. Without a limit on sign-in, nothing stops someone from guessing
  passwords. Without one on sign-up, one person can avoid the cap with many accounts.
- **Design change, to Step 2 locking:** the resource lock does not cover one client
  booking different resources at the same time. Each request could count the holds
  before the other is saved, and both could pass the cap. Creation needs a second
  lock for the client, or an equivalent. Every request must take the two locks in
  the same order, or they can deadlock.
- **Notes:**
  - It comes after F5, which says who the client is.
  - Nobody is signed in yet at sign-in and sign-up, so their limits cannot count by user.
    The limit on sign-up counts by network address.
  - Availability needs no sign-in, so it should have a limit too.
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
  - Following a request into Kafka needs its id in the outbox, which is a new column.
    Step 4 left it to this step, so that one design covers the whole path.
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
  - Which problems send an alert, and how it reaches Mohamed. The payment alerts from
    Step 5 are errors in the log until then.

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
- **Design change, small:** the listening address becomes a setting, which Step 6 left to
  this step.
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
- **Entry conditions for live payments** (decided on 2 January 2027):
  - Email addresses are verified, and a forgotten password can be reset. The application
    sends no email yet.
  - The session policy of Step 6 is checked again: 1 day in total and 8 hours without use.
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
  - **Live payments** are not part of this step. They need their own decision, and the
    entry conditions above.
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
  - Whether the check times from Step 5 suit Moyasar, and whether 7 days is long enough
    to look for a late payment.
- **Sources**, read on 1 January 2027 and to be checked again when the step is planned:
  [payment operations](https://docs.moyasar.com/guides/payment-operations) and
  [webhooks](https://docs.moyasar.com/api/other/webhooks/webhook-reference).
