import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { Client, type DatabaseError } from 'pg';
import { testDatabaseUrl } from './database';
import { createUser } from './users';

// Plain SQL on purpose: these tests prove what the database enforces by
// itself, whatever the application code does.

const EXCLUSION_VIOLATION = '23P01';
const DEADLOCK_DETECTED = '40P01';
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';
const NOT_NULL_VIOLATION = '23502';
const RESTRICT_VIOLATION = '23001';

const at = (time: string): string => `2030-01-01T${time}:00Z`;

describe('database schema', () => {
  let db: Client;
  let resourceId: string;
  let userId: string;

  const connect = async (): Promise<Client> => {
    const client = new Client({ connectionString: testDatabaseUrl() });
    await client.connect();
    return client;
  };

  const createResource = async (): Promise<string> => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO resources (name, price_minor, currency)
       VALUES ('Court', 10000, 'SAR') RETURNING id`,
    );
    return rows[0]!.id;
  };

  const book = async (
    start: string | null,
    end: string | null,
    {
      status = 'CONFIRMED',
      resource = resourceId,
      user = userId,
      client = db,
      key = null,
    }: {
      status?: string;
      resource?: string;
      user?: string;
      client?: Client;
      key?: string | null;
    } = {},
  ): Promise<string> => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO bookings
         (user_id, resource_id, starts_at, ends_at, status, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [user, resource, start, end, status, key],
    );
    return rows[0]!.id;
  };

  const countBookings = async (): Promise<number> => {
    const { rows } = await db.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM bookings WHERE resource_id = $1',
      [resourceId],
    );
    return rows[0]!.count;
  };

  /** Resolves once the client's running statement waits for a lock. */
  const waitUntilBlocked = async (client: Client): Promise<void> => {
    const pid = (client as Client & { processID: number }).processID;
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows } = await db.query<{ blocked: boolean }>(
        'SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked',
        [pid],
      );
      if (rows[0]!.blocked) return;
      await setTimeout(50);
    }
    throw new Error('The statement never waited for a lock');
  };

  const overlapError: Partial<DatabaseError> = {
    code: EXCLUSION_VIOLATION,
    constraint: 'booking_no_overlap',
  };

  beforeAll(async () => {
    db = await connect();
    userId = await createUser(db);
  });

  afterAll(async () => {
    await db.end();
  });

  // A new resource per test keeps tests independent of each other.
  beforeEach(async () => {
    resourceId = await createResource();
  });

  describe('booking_no_overlap', () => {
    // "prisma db verify" cannot see exclusion constraints, so it does not
    // report this one missing. This test does.
    it('exists and is validated', async () => {
      const { rows } = await db.query<{ contype: string; valid: boolean }>(
        `SELECT contype, convalidated AS valid FROM pg_constraint
         WHERE conname = 'booking_no_overlap'
           AND conrelid = 'public.bookings'::regclass`,
      );
      expect(rows).toEqual([{ contype: 'x', valid: true }]);
    });

    it.each([
      ['the same range', '10:00', '11:00'],
      ['a range that overlaps the start', '09:30', '10:30'],
      ['a range that overlaps the end', '10:30', '11:30'],
      ['a range inside it', '10:15', '10:45'],
      ['a range around it', '09:00', '12:00'],
    ])('rejects %s', async (_name, start, end) => {
      await book(at('10:00'), at('11:00'));
      await expect(book(at(start), at(end))).rejects.toMatchObject(
        overlapError,
      );
    });

    it('allows back-to-back bookings', async () => {
      await book(at('10:00'), at('11:00'));
      await book(at('11:00'), at('12:00'));
      await book(at('09:00'), at('10:00'));
      expect(await countBookings()).toBe(3);
    });

    it('allows the same time on another resource', async () => {
      await book(at('10:00'), at('11:00'));
      const resource = await createResource();
      await expect(
        book(at('10:00'), at('11:00'), { resource }),
      ).resolves.toEqual(expect.any(String));
    });

    it.each([
      ['PENDING', 'PENDING'],
      ['PENDING', 'CONFIRMED'],
      ['CONFIRMED', 'PENDING'],
    ])('makes %s block %s', async (first, second) => {
      await book(at('10:00'), at('11:00'), { status: first });
      await expect(
        book(at('10:00'), at('11:00'), { status: second }),
      ).rejects.toMatchObject(overlapError);
    });

    it.each(['CANCELLED', 'EXPIRED'])(
      'frees the time when a booking becomes %s',
      async (status) => {
        const id = await book(at('10:00'), at('11:00'));
        await db.query('UPDATE bookings SET status = $1 WHERE id = $2', [
          status,
          id,
        ]);
        await book(at('10:00'), at('11:00'));
        expect(await countBookings()).toBe(2);
      },
    );

    it('rejects reviving a cancelled booking whose time was taken', async () => {
      const id = await book(at('10:00'), at('11:00'), { status: 'CANCELLED' });
      await book(at('10:00'), at('11:00'));
      await expect(
        db.query(`UPDATE bookings SET status = 'CONFIRMED' WHERE id = $1`, [
          id,
        ]),
      ).rejects.toMatchObject(overlapError);
    });

    it('rejects moving a booking onto another', async () => {
      await book(at('10:00'), at('11:00'));
      const id = await book(at('11:00'), at('12:00'));
      await expect(
        db.query('UPDATE bookings SET starts_at = $1 WHERE id = $2', [
          at('10:30'),
          id,
        ]),
      ).rejects.toMatchObject(overlapError);
    });

    it('makes the second of two open transactions wait, then fail', async () => {
      const [first, second] = await Promise.all([connect(), connect()]);
      try {
        await first.query('BEGIN');
        await second.query('BEGIN');
        await book(at('10:00'), at('11:00'), { client: first });

        let settled = false;
        const outcome = book(at('10:30'), at('11:30'), { client: second }).then(
          () => 'booked',
          (error: unknown) => error,
        );
        void outcome.then(() => (settled = true));

        await waitUntilBlocked(second);
        expect(settled).toBe(false);

        await first.query('COMMIT');
        expect(await outcome).toMatchObject(overlapError);
        await second.query('ROLLBACK');
        expect(await countBookings()).toBe(1);
      } finally {
        await Promise.all([first.end(), second.end()]);
      }
    });

    // Each insert writes its row first and then checks for conflicts, so two
    // simultaneous inserts can wait for each other. PostgreSQL breaks that
    // deadlock by failing one of them. A loser can therefore see either error.
    it('lets exactly one of 20 simultaneous bookings succeed', async () => {
      const clients = await Promise.all(Array.from({ length: 20 }, connect));
      try {
        // Only makes the test faster: the default wait is one second each time.
        await Promise.all(
          clients.map((client) =>
            client.query("SET deadlock_timeout = '50ms'"),
          ),
        );
        const results = await Promise.allSettled(
          clients.map((client) => book(at('10:00'), at('11:00'), { client })),
        );
        const errorCodes = results.flatMap((result) =>
          result.status === 'rejected'
            ? [(result.reason as DatabaseError).code]
            : [],
        );
        expect(errorCodes).toHaveLength(19);
        for (const code of errorCodes) {
          expect([EXCLUSION_VIOLATION, DEADLOCK_DETECTED]).toContain(code);
        }
        expect(await countBookings()).toBe(1);
      } finally {
        await Promise.all(clients.map((client) => client.end()));
      }
    });
  });

  describe('booking', () => {
    it.each([
      ['zero length', '10:00', '10:00'],
      ['an end before its start', '11:00', '10:00'],
    ])('rejects %s', async (_name, start, end) => {
      await expect(book(at(start), at(end))).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });
    });

    it('requires a start, an end, a status and a resource', async () => {
      const missing = { code: NOT_NULL_VIOLATION };
      await expect(book(null, at('11:00'))).rejects.toMatchObject(missing);
      await expect(book(at('10:00'), null)).rejects.toMatchObject(missing);
      await expect(
        book(at('10:00'), at('11:00'), { status: null as never }),
      ).rejects.toMatchObject(missing);
      await expect(
        book(at('10:00'), at('11:00'), { resource: null as never }),
      ).rejects.toMatchObject(missing);
      await expect(
        book(at('10:00'), at('11:00'), { user: null as never }),
      ).rejects.toMatchObject(missing);
    });

    it('rejects an unknown status', async () => {
      await expect(
        book(at('10:00'), at('11:00'), { status: 'MAYBE' }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    });

    it('keeps a resource that has bookings', async () => {
      await book(at('10:00'), at('11:00'));
      await expect(
        db.query('DELETE FROM resources WHERE id = $1', [resourceId]),
      ).rejects.toMatchObject({ code: RESTRICT_VIOLATION });
    });
  });

  it('keeps a user who has bookings', async () => {
    const user = await createUser(db);
    await book(at('10:00'), at('11:00'), { user });
    await expect(
      db.query('DELETE FROM users WHERE id = $1', [user]),
    ).rejects.toMatchObject({ code: RESTRICT_VIOLATION });
  });

  describe('booking idempotency key', () => {
    const repeatedKey: Partial<DatabaseError> = {
      code: UNIQUE_VIOLATION,
      constraint: 'bookings_user_id_idempotency_key_key',
    };

    it('rejects a second booking with the same key at another time', async () => {
      const key = randomUUID();
      await book(at('10:00'), at('11:00'), { key });
      await expect(
        book(at('12:00'), at('13:00'), { key }),
      ).rejects.toMatchObject(repeatedKey);
      expect(await countBookings()).toBe(1);
    });

    it('accepts the same key from another user', async () => {
      const key = randomUUID();
      await book(at('10:00'), at('11:00'), { key });
      await book(at('12:00'), at('13:00'), { key, user: await createUser(db) });
      expect(await countBookings()).toBe(2);
    });

    it('rejects the same key on another resource', async () => {
      const key = randomUUID();
      await book(at('10:00'), at('11:00'), { key });
      const resource = await createResource();
      await expect(
        book(at('10:00'), at('11:00'), { key, resource }),
      ).rejects.toMatchObject(repeatedKey);
    });

    it.each(['CANCELLED', 'EXPIRED'])(
      'keeps the key of a booking that is %s',
      async (status) => {
        const key = randomUUID();
        await book(at('10:00'), at('11:00'), { key, status });
        await expect(
          book(at('10:00'), at('11:00'), { key }),
        ).rejects.toMatchObject(repeatedKey);
      },
    );

    it('allows many bookings without a key', async () => {
      await book(at('10:00'), at('11:00'));
      await book(at('11:00'), at('12:00'));
      expect(await countBookings()).toBe(2);
    });
  });

  describe('resource', () => {
    it.each([
      ['a zero price', 0, 'SAR', CHECK_VIOLATION],
      ['a negative price', -1, 'SAR', CHECK_VIOLATION],
      ['a lowercase currency', 10000, 'sar', CHECK_VIOLATION],
      ['a missing price', null, 'SAR', NOT_NULL_VIOLATION],
      ['a missing currency', 10000, null, NOT_NULL_VIOLATION],
    ])('rejects %s', async (_name, price, currency, code) => {
      await expect(
        db.query(
          `INSERT INTO resources (name, price_minor, currency)
           VALUES ('Court', $1, $2)`,
          [price, currency],
        ),
      ).rejects.toMatchObject({ code });
    });
  });

  describe('payment', () => {
    const pay = async (
      amount: number,
      currency: string,
      {
        gateway = 'mock',
        gatewayPaymentId = null,
        status = 'PENDING',
      }: {
        gateway?: string | null;
        gatewayPaymentId?: string | null;
        status?: string;
      } = {},
    ): Promise<string> => {
      // A cancelled booking blocks no time, so one test can pay several times.
      const bookingId = await book(at('10:00'), at('11:00'), {
        status: 'CANCELLED',
      });
      await db.query(
        `INSERT INTO payments
           (booking_id, gateway, gateway_payment_id, amount_minor, currency, status)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [bookingId, gateway, gatewayPaymentId, amount, currency, status],
      );
      return bookingId;
    };

    it('accepts a positive amount and keeps the paid booking', async () => {
      const bookingId = await pay(1050, 'SAR');
      await expect(
        db.query('DELETE FROM bookings WHERE id = $1', [bookingId]),
      ).rejects.toMatchObject({ code: RESTRICT_VIOLATION });
    });

    it.each([
      ['a zero amount', 0, 'SAR'],
      ['a negative amount', -1, 'SAR'],
      ['a lowercase currency', 1050, 'sar'],
    ])('rejects %s', async (_name, amount, currency) => {
      await expect(pay(amount, currency)).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });
    });

    it.each([
      'PENDING',
      'RESERVED',
      'COLLECTED',
      'RELEASED',
      'REFUNDED',
      'FAILED',
    ])('accepts the status %s', async (status) => {
      await expect(pay(1050, 'SAR', { status })).resolves.toBeDefined();
    });

    it('rejects an unknown status', async () => {
      await expect(
        pay(1050, 'SAR', { status: 'SUCCEEDED' }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    });

    it('requires a gateway', async () => {
      await expect(pay(1050, 'SAR', { gateway: null })).rejects.toMatchObject({
        code: NOT_NULL_VIOLATION,
      });
    });

    it('accepts one payment id only once at each gateway', async () => {
      const gatewayPaymentId = randomUUID();
      await pay(1050, 'SAR', { gatewayPaymentId });
      await pay(1050, 'SAR', { gatewayPaymentId, gateway: 'other' });
      await expect(
        pay(1050, 'SAR', { gatewayPaymentId }),
      ).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
    });

    it('accepts many payments that have not started at the gateway', async () => {
      await pay(1050, 'SAR');
      await expect(pay(1050, 'SAR')).resolves.toBeDefined();
    });
  });

  describe('outbox_events', () => {
    const record = (published: boolean, publishedAt: string | null) =>
      db.query<{ sequence: number }>(
        `INSERT INTO outbox_events
           (resource_id, aggregate_type, aggregate_id, event_type, payload, published, published_at)
         VALUES ($1, 'booking', $1, 'booking.test', '{}', $2, $3)
         RETURNING sequence::int`,
        [resourceId, published, publishedAt],
      );

    it('numbers events in the order they are recorded', async () => {
      const first = await record(false, null);
      const second = await record(false, null);
      expect(second.rows[0]!.sequence).toBeGreaterThan(first.rows[0]!.sequence);
    });

    it('accepts unpublished and published events', async () => {
      await record(false, null);
      await record(true, at('10:00'));
    });

    it.each([
      ['published without a time', true, null],
      ['unpublished with a time', false, at('10:00')],
    ])('rejects an event %s', async (_name, published, publishedAt) => {
      await expect(record(published, publishedAt)).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });
    });
  });
});
