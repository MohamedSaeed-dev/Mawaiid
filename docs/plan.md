# Plan after Step 2

**Nothing in this file is built.** It schedules the work that comes after Step 2
(booking creation). `README.md` describes what exists.

Mohamed's review of Steps 1 and 2 on 1 January 2027 produced eight findings. They
keep their numbers here, F1 to F8. The reasons are from that review. The notes on
design changes come from comparing each finding with the code.

Each step still starts with its own plan, which Mohamed approves before any code
is written. The decisions listed here are made then.

## Schedule

| When | Findings | Changes an existing design? |
| --- | --- | --- |
| Before Step 3 | F1. Automatic tests on every pull request | No |
| Before Step 3 | F2. Schema check at startup | Small: Step 1 startup |
| Step 3 | F8. Random delay between deadlock retries | Small: Step 2 retries |
| Step 3 | F3. Complete the booking lifecycle | **Yes: Step 2 locking code and error answers** |
| Step 4 | F4. Outbox publisher, safe with several instances, with retention | **Probably: Step 1 outbox table** |
| Step 5 | F7. Background expiry job | No: completes the approved option C |
| Step 6, deployment gate | F5. Authentication and ownership | **Yes: Step 2 idempotency keys, and F2** |
| Step 7, deployment gate | F6. Hold-abuse protection | **Yes: Step 2 locking** |

Mohamed set the order of F1 to F6. The places of F7 and F8, and the step numbers
from 4 on, are proposals.

**Deployment gate:** nothing is reachable from the internet until F5 and F6 are
done. This covers every kind of public access, including a temporary tunnel to a
development machine. The hosting provider does not matter to this rule.

## Before Step 3

### F1. Automatic tests on every pull request

- **Work:** a GitHub Actions workflow that runs the unit and integration tests on
  every pull request, with PostgreSQL, Redis and Kafka as services. The existing
  "protect main" ruleset on GitHub then requires green checks before merging.
- **Reason:** nothing runs the tests automatically today, and every guarantee in
  this project rests on them.
- **Design change:** none.
- **Notes:**
  - The ruleset already requires a pull request for `main`, but no checks. It is a
    GitHub setting, not a file. The check is added after the workflow has run once,
    so that it can be selected.
  - The ruleset also restricts updates to `main` to administrators, who can always
    bypass all of its rules. Every merge is such a bypass today, so a required check
    would not stop one. This must change for the check to have an effect.
  - It should not require an approving review. Pull requests are opened from
    Mohamed's account, and GitHub does not let authors approve their own.
  - No test uses Redis yet. It is included so that later steps can rely on it.
- **Decisions:**
  - Define the services in the workflow, or start the existing
    `docker-compose.yml` there so that the versions are written once.
  - How the ruleset binds administrators: remove the update restriction, and then
    remove the bypass or keep it for emergencies only.
  - Whether type check, lint, format check and build are required too.

### F2. Schema check at startup

- **Work:** when the application starts, query `pg_constraint` for the exclusion
  constraint `booking_no_overlap` and the unique constraint
  `booking_idempotency_key_key`. If either is missing, stop with a clear error.
- **Reason:** Prisma cannot see the exclusion constraint, so only documentation
  and the integration tests protect it today. Neither checks the database that the
  application actually connects to.
- **Design change, small:** `PrismaService` only checks at startup that the
  database answers. After this, the application also refuses to start on a database
  without its migrations, so migrations must always run before a start.
- **Notes:**
  - The check should compare the table and the constraint type as well as the name.
  - The names are constants of the bookings module, and `src/core/` should not
    import from a module. The step decides where the check and the names belong.
  - F5 replaces the idempotency constraint. This check must change with it, or the
    application will not start.

## Step 3: complete the booking lifecycle

### F8. Random delay between deadlock retries

- **Work:** wait for a small random time before retrying a booking that
  deadlocked.
- **Reason:** two transactions that deadlocked can otherwise retry in lockstep and
  collide again.
- **Design change, small:** Step 2 retries at once, at most twice. The limit and the
  API stay the same.
- **Why here:** confirmation and cancellation can reuse the same retry code, so it
  is fixed first.
- **Note:** the wait comes after the failed transaction has ended, so it never holds
  a lock.

### F3. Confirmation, cancellation and reading

- **Work:**
  - Endpoints to confirm a payment and to cancel a booking. Both take the same
    resource row lock (`FOR NO KEY UPDATE`) as creation.
  - Confirmation refuses a hold that has expired.
  - Endpoints to get one booking and to list the availability of a resource.
- **Reason:** the lock rule was designed in Step 2, but it is not implemented or
  tested for anything except creation.
- **Design change:**
  - **Locking code.** The lock is a private method that takes a resource id, but
    these requests start from a booking id. They must find the resource, lock it,
    and then read the booking again, because it may have changed while they waited.
    Expiry is checked after the lock with the database clock, as in creation.
  - **Error answers.** Each status has one structure, and 409 is fixed to
    `TIME_TAKEN` with the requested times. "The hold has expired" does not fit it.
    The 404 structure also needs the type `booking`.
  - **Expired holds.** Until F7 runs, and between its runs, an expired hold still
    reads `PENDING`. Availability must count its time as free.
- **Tests that prove it:** confirmation racing a new booking for the same expired
  hold, confirmation racing cancellation, and confirmation of an expired hold.
- **Decisions:**
  - Several structures under 409, or another status for an expired hold.
  - What confirms a payment while payments are a mock, and where the amount comes
    from. Resources have no price.
  - What happens to a payment that succeeds after its hold has expired.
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
    events uses this column, so the publisher may need another column and index.
  - **Claiming.** A claim that outlives its transaction needs new columns.
  - **Retention.** Finding old published events may need an index, and archiving
    needs somewhere to put them.
- **Notes:**
  - `SKIP LOCKED` does not keep events in order. Two instances can claim two events
    of one booking and publish the later one first.
  - A crash after publishing and before marking the event publishes it again, so
    consumers must tolerate repeats.
  - Retention never touches an unpublished event.
- **Decisions:**
  - Kafka partition key: booking or resource.
  - Which order is guaranteed, and how claiming preserves it.
  - Hold the row locks while sending to Kafka, or claim rows for a limited time.
  - Retention period, and delete or archive.

## Step 5: background expiry job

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

## Deployment gate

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

## Open question

**Should the API accept connections only from its own computer until F5 exists?**
Today it listens on every network interface, so other devices on the same network
may reach it. Mohamed has not decided this yet.

## Not scheduled yet

These were planned earlier, and the review did not place them:

- The Kafka consumer that handles repeated events safely
- The Moyassar payment gateway, which replaces the mock
