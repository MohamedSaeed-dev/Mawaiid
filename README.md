# Mawaiid

A booking engine that prevents double bookings. It is built to explore Kafka
event streaming and the transactional Outbox pattern.

## What exists today

- A NestJS project with five empty modules: bookings, resources, payments,
  outbox and events. There are no endpoints and no business logic.
- A PostgreSQL schema for resources, bookings, payments and outbox events. A
  database constraint rejects overlapping bookings of the same resource.
  Integration tests cover it.
- A Docker Compose file that runs PostgreSQL, Redis, Kafka and Kafka UI.

The application does not connect to PostgreSQL, Redis or Kafka yet. Payments are
a database table only, with no payment gateway.

## Tech stack

| Part | Technology |
| --- | --- |
| API | NestJS 12, TypeScript (strict mode) |
| Database | PostgreSQL 18, Prisma 8 |
| Cache | Redis 8 (runs in Docker, not used yet) |
| Events | Kafka 3.9 in KRaft mode, kafkajs (used only by a test so far) |
| Tests | Jest |

## Run it locally

You need Node.js 24.15 or newer and Docker.

```sh
cp .env.example .env
npm install
docker compose up -d --wait
npm run db:migrate
```

PostgreSQL listens on port 5433, and Kafka UI is at <http://localhost:8080>. You
can change the ports in `.env`. If you change `POSTGRES_PORT` or `KAFKA_PORT`,
also change `DATABASE_URL` or `KAFKA_BROKERS`.

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests against PostgreSQL and Kafka. Needs the Docker services. It recreates a separate `mawaiid_test` database each time |
| `npm run typecheck`, `npm run lint`, `npm run build` | Static checks and build |
| `npm run db:emit` | Compiles `src/prisma/contract.prisma` after a schema change |
| `npm run db:plan -- --name <name>` | Writes a migration for a schema change |
| `npm run db:migrate` | Applies migrations |

Always create databases with migrations. `prisma db init` and `prisma db update`
leave out the overlap constraint, and `prisma db verify` does not notice when it
is missing.

## Decision log
