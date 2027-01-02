# Instructions for Claude

Mawaiid is a booking engine that prevents double bookings. Mohamed is the
architect and reviewer. Claude writes the code.

## How we work

- Work in small steps. Plan first and wait for approval before writing code.
- Do only the approved step. Then summarize what was created and decided, and
  stop for review.
- When a design choice has real trade-offs (locking, Kafka partitioning,
  delivery semantics), present the options and let Mohamed choose.
- Prefer boring, production-grade patterns. Leave no placeholder TODOs.
- Every module has Jest unit tests for its core logic.
- `README.md` describes only what exists.
- `docs/plan.md` schedules the work that is not built yet. Update it when a step
  is finished or its plan changes.
- At the end of each step, update `docs/showcase.html`: architecture diagram,
  module map, decision log and results. Label planned items "target" and working
  code "done". The file is local and private. Never commit or publish it.
- Check changes against `REVIEW.md` before asking for a review.

## Structure

| Folder | Contents |
| --- | --- |
| `src/core/` | Application infrastructure: auth, database and migrations, cache, logger, locale, secrets |
| `src/modules/` | Business modules: users, resources, bookings, payments, outbox, events, scheduled-jobs |
| `src/common/` | Components shared by several modules |
| `test/integration/` | Tests that need the Docker services |

Each module keeps its services, controllers, business rules, error classes and
unit tests in `services/`, `controllers/`, `rules/`, `errors/` and `tests/`.
DTOs are in `dtos/` and are defined with Zod. Its interfaces, types, enums and
constants are in `interfaces/`, `types/`, `enums/` and `constants/`, never
inside a service or controller. Shared ones go under `src/common/`.

Module names are plural. Table names are plural and in `snake_case`, such as
`outbox_events`. The `outbox` module keeps its name, because it is the name of the
pattern.

To rename a table, change its `@@map` and plan a migration. Check that the plan renames
the table and does not drop it.

Create a folder when its first real code arrives. Today `core/` has `auth`, `database`
and `secrets`.

## Commands

| Command | Use |
| --- | --- |
| `docker compose up -d --wait` | Start PostgreSQL, Redis, Kafka and Kafka UI |
| `npm test` | Unit tests |
| `npm run test:integration` | Database, application and Kafka tests |
| `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` | Static checks and build |

## Database

Everything about Prisma is in `src/core/database/`. To change the schema:

1. Edit the model's file in `schema/`. A new file must start with
   `// use prisma-8`. Prisma silently skips a file without that line.
2. Run `npm run db:emit`, then `npm run db:plan -- --name <name>`.
3. Review the new migration, then run `npm run db:migrate`.

Things to know:

- Prisma cannot see `booking_no_overlap`, the constraint that prevents double
  bookings. `prisma db verify` passes without it. The integration tests check it.
- The application does not start if a constraint in the bookings module's
  `REQUIRED_CONSTRAINTS` is missing. Change that list in the same step as the
  constraint. Only the table, name and type are compared.
- Create databases with migrations only. `prisma db init` and `prisma db update`
  leave that constraint out.
- Everything that changes a booking runs through `ResourceTransactionService` in the
  bookings module. It locks the resource and retries after a deadlock.
- Expire holds only through `HoldExpiryService.expire`, which also records the event.
- Two simultaneous bookings can fail with a deadlock (`40P01`) as well as an
  overlap (`23P01`).

## Performance

- Never run a query for each row of a result (the N+1 problem). Read related rows with
  one query, and write many rows with one statement, such as `createAll` or `updateAll`.
- A loop may use the database or an outside service for each item only when each item
  needs its own lock, transaction or call. Limit how many it handles, and say why in a
  comment.
- Filter, sort and limit in the database, not in code. Limit every query whose result
  can grow without bound, and select only the columns you need when reading many rows.
- A query on a table that grows needs an index that fits it. Check it with
  `EXPLAIN ANALYZE` on many rows before asking for a review.
- Keep a resource locked as briefly as possible, because its other bookings wait.
- Measure before making code more complicated for speed, and give the numbers in the
  pull request.

## Accounts

- `@nestjs/authentication` makes the tokens, hashes the passwords and decides when a session
  ends. Write no security code of our own around it, and weaken none of its defaults.
- Its version is pinned exactly. Before changing it, read what changed, and run the
  package's storage tests in `session-store.int-spec.ts`.
- Only the services in `src/core/auth/` use the `sessions` table.
- Never log or return a password, a password hash or a token.
- Email addresses are not verified, so never use one to decide who someone is.

## Payments

- Other modules use only the `PaymentGateway` interface. They never see a gateway's
  own statuses, errors or data.
- Never call a gateway while a resource or a payment row is locked. Save first what is
  owed, so that repeating the request or the reconciliation job finishes a call that
  failed.
- Once a payment exists, change its next check only through `PaymentChecksService`. It keeps
  an earlier check that was set while the gateway was asked.
- `RELEASED`, `REFUNDED` and `FAILED` are final. Change a payment's status only through
  `PaymentsService.saveStatus`.
- `PaymentsService.giveBack` throws when the gateway refuses or is unavailable. A request
  hides that, because the reconciliation job tries again.
- When a confirmed booking can never be paid, end it with
  `BookingLifecycleService.endUnpaid` before saving `RELEASED` or `FAILED`. A final
  payment is never checked again, so the other order can leave it unpaid.
- For the same reason, log the alert about a refund made outside the application before
  saving `REFUNDED`.
- Every gateway passes the shared tests in `payment-gateway.contract.ts`, in the
  `tests/` folder of the payments module.
- The `mock_payments` table stands for another company's system. Only
  `MockPaymentGateway` uses it. Other code asks the gateway.
- Everything that changes a booking's status calls `PaymentChecksService.checkSoon` in the
  same transaction, so that money it leaves owed is found. So does a request that finds an
  open payment on a booking that has already ended.
- `readStatus` trusts a saved payment that is already paid. `askStatus` always asks the
  gateway.
- `PAYMENT_GATEWAY` chooses the gateway for new payments. A saved payment stays with
  the gateway where it started.

## Events

- Record a booking event only through `BookingEventsService`, while the resource is
  locked. The lock is what makes the sequence numbers match the real order.
- Kafka can deliver an event more than once, and a repeat can come after newer events.
  A consumer recognises it by its event id.
- Sort events by `sequence`, never by time or by order of arrival.
- Count an event as sent only when Kafka says where it stored it. On a new topic, the
  client can report success for an event that was never stored.
- The history can be behind the booking. Never use it to decide what a booking allows.

## Recurring work

- Use a scheduled job, never `setInterval` or a loop with `setTimeout`. Every schedule is
  in the `scheduled-jobs` module. Its jobs only call the module that does the work.
- A short wait before a retry, as after a deadlock, is not recurring work.
- Give each job `waitForCompletion: true`, so that its runs never overlap in one instance.
- Every instance of the application runs every job, so the work itself must be safe with
  several instances.
- A job that changes bookings or payments has an on/off setting. `readSecrets` turns it on
  by default. The `Secrets` constructor leaves it off, so that a test must ask for it.
  Turn it off in `listening-address.int-spec.ts` too, because that test reads the real
  settings.
- `whole-path.int-spec.ts` runs every registered job in two instances. Turn a new job's
  setting on there.

## HTTP

The application runs on the NestJS Node adapter (`@nestjs/platform-node`), not
Express. Tests must pass `new NodeAdapter()` to `createNestApplication()`.

It listens on `127.0.0.1` only, until the deployment step (`docs/plan.md`).

`AppModule` validates every parameter that has a schema, such as
`@Body({ schema })`, and every response with `@SerializeOptions({ schema })`. A
parameter without a schema is not validated.

Every answer is in one envelope. `SuccessEnvelopeInterceptor` wraps what a
controller returns, and `ErrorEnvelopeFilter` wraps errors. A new error status
needs its own structure in `src/common/dtos/error-envelope.dto.ts`, and so does a new
`error.code` of 409.

Show a booking through `asShown`, so that a hold that has lapsed reads `EXPIRED` even
while its row still says `PENDING`.
