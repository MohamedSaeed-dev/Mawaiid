# Mawaiid

A booking engine that prevents double bookings. It is built to explore Kafka
event streaming and the transactional Outbox pattern.

## What exists today

- A NestJS application that connects to PostgreSQL when it starts. It has no
  endpoints yet.
- The logic that creates a booking. It holds the time for 15 minutes by default
  and records an event in the outbox table in the same transaction.
  - Requests for the same resource take turns, so only one can get a given time.
  - A repeated request with the same idempotency key returns the original booking.
  - An expired hold is released when a new booking needs its time.
- Empty modules for resources, payments and events.
- A PostgreSQL schema for resources, bookings, payments and outbox events. A
  database constraint rejects overlapping bookings of the same resource.
  Integration tests cover it.
- A Docker Compose file that runs PostgreSQL, Redis, Kafka and Kafka UI.

The application does not connect to Redis or Kafka yet, so recorded events are not
published. Payments are a database
table only, with no payment gateway.

## Tech stack

| Part | Technology |
| --- | --- |
| API | NestJS 12 on its Node adapter (`node:http`, no Express), TypeScript (strict mode) |
| Database | PostgreSQL 18, Prisma 8 |
| Cache | Redis 8 (runs in Docker, not used yet) |
| Events | Kafka 3.9 in KRaft mode, kafkajs (used only by a test so far) |
| Tests | Jest |

## Project structure

| Folder | Contents |
| --- | --- |
| `src/core/database` | Everything about Prisma: module, service, one schema file per model, migrations |
| `src/core/secrets` | Reads and checks the environment settings |
| `src/modules` | The business modules |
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

PostgreSQL listens on port 5433, and Kafka UI is at <http://localhost:8080>. You
can change the ports in `.env`. If you change `POSTGRES_PORT` or `KAFKA_PORT`,
also change `DATABASE_URL` or `KAFKA_BROKERS`.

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
is missing.

## Decision log
