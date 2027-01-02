import { Client } from 'pg';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { PaymentChecksService } from '../../src/modules/payments/services/payment-checks.service';
import type { Payment } from '../../src/modules/payments/types/payment.type';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { testKafkaBrokers } from './kafka';
import { createUser } from './users';

// A database of its own, because a claim takes whichever payment is due.
const databaseName = 'mawaiid_payment_checks_test';
const MINUTE = 60 * 1000;

describe('PaymentChecksService', () => {
  const secrets = new Secrets(
    3000,
    testDatabaseUrl(databaseName),
    15,
    'mock',
    testKafkaBrokers(),
  );
  let db: Client;
  let userId: string;
  let bookingId: string;
  let instances: { prisma: PrismaService; checks: PaymentChecksService }[];

  const connect = async (): Promise<Client> => {
    const client = new Client({ connectionString: secrets.databaseUrl });
    await client.connect();
    return client;
  };

  beforeAll(async () => {
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    db = await connect();
    userId = await createUser(db);
    // Each has its own connections, like an instance of the application.
    instances = Array.from({ length: 4 }, () => {
      const prisma = new PrismaService(secrets);
      return { prisma, checks: new PaymentChecksService(prisma) };
    });
  });

  afterAll(async () => {
    await Promise.all(
      (instances ?? []).map(({ prisma }) => prisma.onApplicationShutdown()),
    );
    await db?.end();
    await dropDatabase(databaseName);
  });

  beforeEach(async () => {
    await db.query('TRUNCATE resources, bookings, payments CASCADE');
    const { rows } = await db.query<{ id: string }>(
      `WITH resource AS (
         INSERT INTO resources (name, price_minor, currency)
         VALUES ('Court', 10000, 'SAR') RETURNING id
       )
       INSERT INTO bookings (user_id, resource_id, starts_at, ends_at)
       SELECT $1, id, '2030-01-01T10:00Z', '2030-01-01T11:00Z' FROM resource
       RETURNING id`,
      [userId],
    );
    bookingId = rows[0]!.id;
  });

  /** The next check is relative to now. Null means that there is none. */
  const addPayments = async (
    nextCheckIn: string | null,
    { status = 'PENDING', gateway = 'mock', count = 1 } = {},
  ): Promise<string[]> => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO payments
         (booking_id, gateway, amount_minor, currency, status, next_check_at)
       SELECT $1, $2, 10000, 'SAR', $3, now() + $4::interval
       FROM generate_series(1, $5::int)
       RETURNING id`,
      [bookingId, gateway, status, nextCheckIn, count],
    );
    return rows.map(({ id }) => id);
  };

  const saved = async (id: string): Promise<Payment> =>
    (await instances[0]!.prisma.client.orm.public.Payment.where({
      id,
    }).first())!;

  const expectIn = (time: Date | null, delayMs: number) => {
    // The containers and the tests can disagree by a moment.
    expect(Math.abs(time!.getTime() - Date.now() - delayMs)).toBeLessThan(
      10_000,
    );
  };

  const claim = async (): Promise<Payment> =>
    (await instances[0]!.checks.claimNext())!;

  describe('claimNext', () => {
    it('returns the payment as it is saved, due again in 5 minutes', async () => {
      const [id] = await addPayments('-1 second');
      const claimed = await claim();
      expect(claimed).toEqual(await saved(id!));
      expectIn(claimed.nextCheckAt, 5 * MINUTE);
      expect(await instances[1]!.checks.claimNext()).toBeNull();
    });

    it('takes the longest due first', async () => {
      const [second] = await addPayments('-1 minute');
      const [first] = await addPayments('-1 hour');
      expect((await claim()).id).toBe(first);
      expect((await claim()).id).toBe(second);
    });

    it('takes only payments that are due and not final', async () => {
      await addPayments('1 minute');
      await addPayments(null);
      for (const status of ['RELEASED', 'REFUNDED', 'FAILED']) {
        await addPayments('-1 hour', { status });
      }
      expect(await instances[0]!.checks.claimNext()).toBeNull();

      for (const status of ['PENDING', 'RESERVED', 'COLLECTED']) {
        const [id] = await addPayments('-1 hour', { status });
        expect(await claim()).toMatchObject({ id, status });
      }
    });

    it('skips the payments of the named gateways', async () => {
      await addPayments('-1 hour', { gateway: 'down' });
      await addPayments('-1 hour', { gateway: 'also down' });
      const [id] = await addPayments('-1 minute');
      const { checks } = instances[0]!;
      expect((await checks.claimNext(['down', 'also down']))!.id).toBe(id);
      expect(await checks.claimNext(['down', 'also down'])).toBeNull();
      expect((await checks.claimNext(['down']))!.gateway).toBe('also down');
    });

    it('gives each payment to one of several instances', async () => {
      const ids = await addPayments('-1 minute', { count: 60 });
      const claimed: string[] = [];
      await Promise.all(
        // Two at a time in each instance, to make them meet more often.
        [...instances, ...instances].map(async ({ checks }) => {
          for (;;) {
            const payment = await checks.claimNext();
            if (!payment) break;
            claimed.push(payment.id);
          }
        }),
      );
      expect(claimed.sort()).toEqual(ids.sort());
    });

    it('passes over a payment that is being changed, without waiting', async () => {
      const [locked] = await addPayments('-1 hour');
      const [free] = await addPayments('-1 minute');
      const holder = await connect();
      try {
        await holder.query('BEGIN');
        await holder.query('SELECT FROM payments WHERE id = $1 FOR UPDATE', [
          locked,
        ]);
        expect((await claim()).id).toBe(free);
        expect(await instances[0]!.checks.claimNext()).toBeNull();
      } finally {
        await holder.end();
      }
      expect((await claim()).id).toBe(locked);
    });

    it('offers a payment again when its claim runs out', async () => {
      const [id] = await addPayments('-1 second');
      await claim();
      // As if 5 minutes passed after the instance that claimed it stopped.
      await db.query(
        `UPDATE payments SET next_check_at = next_check_at - interval '5 minutes'`,
      );
      expect((await instances[1]!.checks.claimNext())!.id).toBe(id);
    });
  });

  describe('scheduleNext', () => {
    it('saves the delay and the attempts', async () => {
      await addPayments('-1 second');
      const claimed = await claim();
      const next = { delayMs: 60 * MINUTE, attempts: 2 };
      expect(await instances[0]!.checks.scheduleNext(claimed, next)).toBe(true);
      const payment = await saved(claimed.id);
      expectIn(payment.nextCheckAt, 60 * MINUTE);
      expect(payment.checkAttempts).toBe(2);
    });

    it('ends the checks of a payment', async () => {
      await addPayments('-1 second');
      const claimed = await claim();
      const next = { delayMs: null, attempts: 0 };
      expect(await instances[0]!.checks.scheduleNext(claimed, next)).toBe(true);
      expect((await saved(claimed.id)).nextCheckAt).toBeNull();
    });

    it('keeps the earlier check of a booking that changed after the claim', async () => {
      await addPayments('-1 second');
      const claimed = await claim();
      const { prisma, checks } = instances[1]!;
      await checks.checkSoon([bookingId], new Date(), prisma.client.orm);

      const next = { delayMs: null, attempts: 5 };
      expect(await instances[0]!.checks.scheduleNext(claimed, next)).toBe(
        false,
      );
      const payment = await saved(claimed.id);
      expectIn(payment.nextCheckAt, MINUTE);
      expect(payment.checkAttempts).toBe(0);
    });
  });

  it('checks every payment of a booking soon, except final ones', async () => {
    const open = [
      ...(await addPayments(null)),
      ...(await addPayments('1 day', { status: 'COLLECTED' })),
    ];
    const [failed] = await addPayments(null, { status: 'FAILED' });
    const { prisma, checks } = instances[0]!;
    await checks.checkSoon([bookingId], new Date(), prisma.client.orm);
    for (const id of open) expectIn((await saved(id)).nextCheckAt, MINUTE);
    expect((await saved(failed!)).nextCheckAt).toBeNull();
  });
});
