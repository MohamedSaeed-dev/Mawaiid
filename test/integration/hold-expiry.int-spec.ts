import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { MAX_EXPIRED_HOLDS } from '../../src/modules/bookings/constants/booking.constants';
import { BookingEventsService } from '../../src/modules/bookings/services/booking-events.service';
import { HoldExpiryService } from '../../src/modules/bookings/services/hold-expiry.service';
import { ResourceTransactionService } from '../../src/modules/bookings/services/resource-transaction.service';
import { OutboxService } from '../../src/modules/outbox/services/outbox.service';
import { PaymentChecksService } from '../../src/modules/payments/services/payment-checks.service';
import { HOLD_EXPIRY_JOB } from '../../src/modules/scheduled-jobs/constants/scheduled-jobs.constants';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { testKafkaBrokers } from './kafka';
import { createUser } from './users';

// A database of its own, because the job expires every overdue hold it finds.
const databaseName = 'mawaiid_hold_expiry_test';

describe('Hold expiry', () => {
  const secrets = new Secrets(
    3000,
    testDatabaseUrl(databaseName),
    15,
    'mock',
    testKafkaBrokers(),
    false,
    false,
    true,
  );
  let db: Client;
  let userId: string;
  let instances: { prisma: PrismaService; expiry: HoldExpiryService }[];

  const connect = async (): Promise<Client> => {
    const client = new Client({ connectionString: secrets.databaseUrl });
    await client.connect();
    return client;
  };

  /** Each has its own connections, like an instance of the application. */
  const createInstance = () => {
    const prisma = new PrismaService(secrets);
    return {
      prisma,
      expiry: new HoldExpiryService(
        secrets,
        prisma,
        new ResourceTransactionService(prisma),
        new BookingEventsService(new OutboxService()),
        new PaymentChecksService(prisma),
      ),
    };
  };

  beforeAll(async () => {
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    db = await connect();
    userId = await createUser(db);
    instances = Array.from({ length: 4 }, createInstance);
  });

  afterAll(async () => {
    await Promise.all(
      (instances ?? []).map(({ prisma }) => prisma.onApplicationShutdown()),
    );
    await db?.end();
    await dropDatabase(databaseName);
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    await db.query(
      'TRUNCATE resources, bookings, payments, outbox_events CASCADE',
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const createResource = async (): Promise<string> => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO resources (name, price_minor, currency)
       VALUES ('Court', 10000, 'SAR') RETURNING id`,
    );
    return rows[0]!.id;
  };

  /** Adds bookings one after another. The interval is relative to now. */
  const addBookings = async (
    resourceId: string,
    expiresIn: string | null,
    { status = 'PENDING', count = 1, day = 1 } = {},
  ): Promise<string[]> => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO bookings
         (user_id, resource_id, starts_at, ends_at, status, expires_at)
       SELECT $6, $1, start, start + interval '1 minute', $2, now() + $3::interval
       FROM (
         SELECT '2030-01-01T00:00:00Z'::timestamptz
           + make_interval(days => $5::int, mins => n) AS start
         FROM generate_series(1, $4::int) AS n
       ) AS times
       RETURNING id`,
      [resourceId, status, expiresIn, count, day, userId],
    );
    return rows.map(({ id }) => id);
  };

  const statusOf = async (id: string) =>
    (
      await db.query<{ status: string }>(
        'SELECT status FROM bookings WHERE id = $1',
        [id],
      )
    ).rows[0]!.status;

  const countPending = async () =>
    (
      await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM bookings WHERE status = 'PENDING'`,
      )
    ).rows[0]!.count;

  const events = async () =>
    (
      await db.query<{ aggregate_id: string; event_type: string }>(
        'SELECT aggregate_id, event_type FROM outbox_events',
      )
    ).rows;

  const waitUntilBlockedBy = async (holder: Client): Promise<void> => {
    const pid = (holder as Client & { processID: number }).processID;
    for (let attempt = 0; attempt < 200; attempt++) {
      const { rows } = await db.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND $1 = ANY (pg_blocking_pids(pid))`,
        [pid],
      );
      if (rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('The job never waited for the resource');
  };

  it('expires only holds whose time has passed, with one event each', async () => {
    const resourceId = await createResource();
    const [overdue] = await addBookings(resourceId, '-1 second', { day: 1 });
    const others = [
      ...(await addBookings(resourceId, '1 minute', { day: 2 })),
      ...(await addBookings(resourceId, null, { day: 3, status: 'CONFIRMED' })),
      ...(await addBookings(resourceId, '-1 day', {
        day: 4,
        status: 'CANCELLED',
      })),
      ...(await addBookings(resourceId, '-1 day', {
        day: 5,
        status: 'EXPIRED',
      })),
    ];

    await instances[0]!.expiry.expireOverdueHolds();

    expect(await statusOf(overdue!)).toBe('EXPIRED');
    const statuses: string[] = [];
    for (const id of others) statuses.push(await statusOf(id));
    expect(statuses).toEqual(['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED']);
    expect(await events()).toEqual([
      { aggregate_id: overdue, event_type: 'booking.expired' },
    ]);

    await instances[0]!.expiry.expireOverdueHolds();
    expect(await events()).toHaveLength(1);
  });

  it('records the events of many holds in the order they expired, in the same transaction', async () => {
    const resourceId = await createResource();
    const ids = await addBookings(resourceId, '-1 minute', { count: 50 });
    const { prisma, expiry } = instances[0]!;
    const transactions = new ResourceTransactionService(prisma);

    const undone = transactions.run(resourceId, async (tx) => {
      await expiry.expire(tx, ids, new Date());
      throw new Error('undo');
    });
    await expect(undone).rejects.toThrow('undo');
    expect(await countPending()).toBe(50);
    expect(await events()).toEqual([]);

    const expired = await transactions.run(resourceId, (tx) =>
      expiry.expire(tx, ids, new Date()),
    );

    expect(expired).toHaveLength(50);
    const { rows } = await db.query(
      `SELECT resource_id, aggregate_type, aggregate_id, event_type, payload
       FROM outbox_events ORDER BY sequence`,
    );
    expect(rows).toEqual(
      expired.map(({ id, startsAt, endsAt, expiresAt }) => ({
        resource_id: resourceId,
        aggregate_type: 'booking',
        aggregate_id: id,
        event_type: 'booking.expired',
        payload: {
          bookingId: id,
          resourceId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          status: 'EXPIRED',
          expiresAt: expiresAt!.toISOString(),
        },
      })),
    );
  });

  it('records one event for each hold when several instances run together', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      ids.push(
        ...(await addBookings(await createResource(), '-1 minute', {
          count: 10,
        })),
      );
    }

    await Promise.all(
      instances.map(({ expiry }) => expiry.expireOverdueHolds()),
    );

    expect(await countPending()).toBe(0);
    const recorded = (await events()).map((event) => event.aggregate_id);
    expect(recorded.sort()).toEqual(ids.sort());
  });

  it.each(['CONFIRMED', 'CANCELLED'])(
    'leaves a hold that became %s while the job waited for the resource',
    async (status) => {
      const resourceId = await createResource();
      const [id] = await addBookings(resourceId, '-1 second');
      const holder = await connect();
      try {
        await holder.query('BEGIN');
        await holder.query('SELECT FROM resources WHERE id = $1 FOR UPDATE', [
          resourceId,
        ]);
        const run = instances[0]!.expiry.expireOverdueHolds();
        await waitUntilBlockedBy(holder);
        await holder.query('UPDATE bookings SET status = $1 WHERE id = $2', [
          status,
          id,
        ]);
        await holder.query('COMMIT');
        await run;
      } finally {
        await holder.end();
      }

      expect(await statusOf(id!)).toBe(status);
      expect(await events()).toEqual([]);
    },
  );

  it('skips a busy resource, and expires its holds in the next run', async () => {
    const [busy, free] = [await createResource(), await createResource()];
    // The busy one is longer overdue, so the job tries it first.
    const [waiting] = await addBookings(busy, '-1 hour');
    const [expired] = await addBookings(free, '-1 minute');
    const holder = await connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT FROM resources WHERE id = $1 FOR UPDATE', [
        busy,
      ]);
      await instances[0]!.expiry.expireOverdueHolds();
      expect(await statusOf(waiting!)).toBe('PENDING');
      expect(await statusOf(expired!)).toBe('EXPIRED');
    } finally {
      await holder.end();
    }

    await instances[0]!.expiry.expireOverdueHolds();
    expect(await statusOf(waiting!)).toBe('EXPIRED');
  });

  it('leaves what does not fit in one run to the next', async () => {
    const resourceId = await createResource();
    await addBookings(resourceId, '-1 minute', {
      count: MAX_EXPIRED_HOLDS + 1,
    });

    await instances[0]!.expiry.expireOverdueHolds();
    expect(await countPending()).toBe(1);

    await instances[0]!.expiry.expireOverdueHolds();
    expect(await countPending()).toBe(0);
  });

  it('runs as a scheduled job, and finishes its resource before the application closes', async () => {
    const resourceId = await createResource();
    const [id] = await addBookings(resourceId, '-1 minute');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(secrets)
      .compile();
    const app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
    const job = app.get(SchedulerRegistry).getCronJob(HOLD_EXPIRY_JOB.name);
    const holder = await connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT FROM resources WHERE id = $1 FOR UPDATE', [
        resourceId,
      ]);
      void job.fireOnTick();
      await waitUntilBlockedBy(holder);
      const closed = app.close();
      await holder.query('COMMIT');
      await closed;
    } finally {
      await holder.end();
    }

    expect(await statusOf(id!)).toBe('EXPIRED');
  });
});
