# Review rules

Check every change against these rules before it is merged.

## Structure

- Infrastructure is in `src/core/`, business modules are in `src/modules/` and
  shared components are in `src/common/`.
- Prisma has its own module that contains everything about it: service, schema,
  generated contract and migrations. Nothing else creates a Prisma client or a
  database connection.
- Services, controllers, business rules, error classes and unit tests are in
  their module's `services/`, `controllers/`, `rules/`, `errors/` and `tests/`
  folders.
- DTOs are in their module's `dtos/` folder and are defined with Zod.
- Interfaces, types, enums and constants are in their module's `interfaces/`,
  `types/`, `enums/` and `constants/` folders. Shared ones are in the same folders under `src/common/`.
  Services and controllers import them and declare none.
- New modules have plural names. New tables have plural names in `snake_case`.
- Each Prisma model is in its own file in `src/core/database/schema/`, and the
  file starts with `// use prisma-8`.

## Database

- Every schema change comes with a migration.
- An applied migration is never edited. Add a new one.
- `booking_no_overlap` still exists, and its integration tests pass.
- A hand-written SQL step in a migration has a check before and after it.

## Events

- Every event is recorded in the transaction of the change it describes, while the
  resource is locked.
- Every consumer gives the same result when an event arrives twice or late, and a test
  shows it.
- Nothing waits for Kafka while a resource is locked.

## Payments

- No gateway is called while a resource or a payment row is locked.
- Every change of a booking's status sets the next check of its payments in the same
  transaction.
- Money that is owed is never given up, and a test shows what happens when the gateway
  fails.
- A payment becomes final only after everything that depends on it is done or logged,
  because a final payment is never checked again.
- What the application cannot settle is logged for a person, not decided silently.

## Recurring work

- It runs as a scheduled job in `src/modules/scheduled-jobs/`, not with `setInterval` or
  `setTimeout`. A short wait before a retry is not recurring work.
- It is safe when several instances run it at the same time.

## Performance

- No query runs once for each row of a result (the N+1 problem). A loop that needs its
  own lock, transaction or outside call for each item has a limit and a comment that
  says why.
- Every query whose result can grow without bound has a limit.
- A new query on a table that grows has a fitting index, checked with `EXPLAIN ANALYZE`
  on many rows.
- A resource stays locked only for the work that needs the lock.

## Code

- TypeScript strict mode stays on, with no `any`.
- Core logic has unit tests. Rules that the database enforces have integration
  tests.
- Every API answer is in the shared envelope. Each status code has its own
  structure, and 409 has one for each `error.code`. Errors are defined in
  `src/common/dtos/error-envelope.dto.ts`.
- There are no placeholder TODOs and no code for a later step.
- Secrets are read only through `src/core/secrets/`, and are never logged or
  committed.

## Decisions and documents

- A choice with real trade-offs was put to Mohamed, not made silently.
- `README.md` describes only what exists.
- `docs/showcase.html` is not in the commit.
