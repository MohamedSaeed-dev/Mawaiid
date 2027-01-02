import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test, type TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import { BookingsModule } from '../../src/modules/bookings/bookings.module';
import { MAX_CHECKED_PAYMENTS } from '../../src/modules/bookings/constants/reconciliation.constants';
import { BookingLifecycleService } from '../../src/modules/bookings/services/booking-lifecycle.service';
import { BookingsService } from '../../src/modules/bookings/services/bookings.service';
import { HoldExpiryService } from '../../src/modules/bookings/services/hold-expiry.service';
import { PaymentReconciliationService } from '../../src/modules/bookings/services/payment-reconciliation.service';
import {
  PaymentGatewayUnavailableError,
  PaymentRefusedError,
} from '../../src/modules/payments/errors/payment.errors';
import { MockPaymentGateway } from '../../src/modules/payments/services/mock-payment-gateway.service';
import { PAYMENT_RECONCILIATION_JOB } from '../../src/modules/scheduled-jobs/constants/scheduled-jobs.constants';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { testKafkaBrokers } from './kafka';

// A database of its own, because the job checks every payment that is due.
const databaseName = 'mawaiid_reconciliation_test';
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('Payment reconciliation', () => {
  const secrets = new Secrets(
    3000,
    testDatabaseUrl(databaseName),
    15,
    'mock',
    testKafkaBrokers(),
    false,
    false,
    true,
    true,
  );
  let db: Client;
  let instances: TestingModule[];
  let bookings: BookingsService;
  let lifecycle: BookingLifecycleService;
  let job: PaymentReconciliationService;
  let gateway: MockPaymentGateway;
  let logged: jest.SpyInstance;
  let resourceId: string;

  /** Each has its own connections, like an instance of the application. */
  const createInstance = async (): Promise<TestingModule> => {
    const moduleRef = await Test.createTestingModule({
      imports: [SecretsModule, PrismaModule, BookingsModule],
    })
      .overrideProvider(Secrets)
      .useValue(secrets)
      .compile();
    return moduleRef.init();
  };

  beforeAll(async () => {
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    db = new Client({ connectionString: secrets.databaseUrl });
    await db.connect();
    instances = await Promise.all(Array.from({ length: 3 }, createInstance));
    const [first] = instances;
    bookings = first!.get(BookingsService);
    lifecycle = first!.get(BookingLifecycleService);
    job = first!.get(PaymentReconciliationService);
    gateway = first!.get(MockPaymentGateway, { strict: false });
  });

  afterAll(async () => {
    await Promise.all((instances ?? []).map((instance) => instance.close()));
    await db?.end();
    await dropDatabase(databaseName);
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    logged = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    await db.query(
      'TRUNCATE resources, bookings, payments, mock_payments, outbox_events CASCADE',
    );
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO resources (name, price_minor, currency)
       VALUES ('Court', 10000, 'SAR') RETURNING id`,
    );
    resourceId = rows[0]!.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const unavailable = () => new PaymentGatewayUnavailableError();
  const refused = () => new PaymentRefusedError('no');

  const bookAndPay = async (): Promise<string> => {
    const { booking } = await bookings.create({
      resourceId,
      idempotencyKey: randomUUID(),
      startsAt: new Date('2030-01-01T10:00:00Z'),
      endsAt: new Date('2030-01-01T11:00:00Z'),
    });
    await lifecycle.startPayment(booking.id);
    return booking.id;
  };

  /** A confirmed booking whose money is only reserved. */
  const confirmWithoutCollecting = async (): Promise<string> => {
    const id = await bookAndPay();
    jest.spyOn(gateway, 'collect').mockRejectedValueOnce(unavailable());
    await lifecycle.confirm(id);
    expect(await stateOf(id)).toMatchObject({
      booking: 'CONFIRMED',
      saved: 'RESERVED',
    });
    return id;
  };

  const start = (id: string) =>
    db.query(
      `UPDATE bookings SET starts_at = now() - interval '1 minute' WHERE id = $1`,
      [id],
    );

  /** Lets the time of every planned check come. */
  const makeDue = () =>
    db.query(
      `UPDATE payments SET next_check_at = now() - interval '1 second'
       WHERE next_check_at IS NOT NULL`,
    );

  const runWhenDue = async (): Promise<void> => {
    await makeDue();
    await job.reconcile();
  };

  const stateOf = async (bookingId: string) => {
    const { rows } = await db.query<{
      booking: string;
      saved: string;
      at_gateway: string;
      attempts: number;
      next_check: number | null;
    }>(
      `SELECT b.status AS booking, p.status AS saved, m.status AS at_gateway,
         p.check_attempts AS attempts,
         round(extract(epoch FROM p.next_check_at - now()))::int AS next_check
       FROM bookings b JOIN payments p ON p.booking_id = b.id
       LEFT JOIN mock_payments m ON m.id = p.gateway_payment_id
       WHERE b.id = $1 ORDER BY p.id DESC LIMIT 1`,
      [bookingId],
    );
    return rows[0]!;
  };

  const gatewayIdOf = async (bookingId: string): Promise<string> =>
    (
      await db.query<{ gateway_payment_id: string }>(
        'SELECT gateway_payment_id FROM payments WHERE booking_id = $1',
        [bookingId],
      )
    ).rows[0]!.gateway_payment_id;

  const expectNextCheckIn = async (
    bookingId: string,
    seconds: number,
  ): Promise<void> => {
    const { next_check } = await stateOf(bookingId);
    expect(next_check).toBeGreaterThan(seconds - 20);
    expect(next_check).toBeLessThanOrEqual(seconds);
  };

  const alerts = () => logged.mock.calls.map(([message]) => String(message));

  const eventsOf = async (bookingId: string): Promise<string[]> =>
    (
      await db.query<{ event_type: string }>(
        `SELECT event_type FROM outbox_events WHERE aggregate_id = $1
         ORDER BY sequence`,
        [bookingId],
      )
    ).rows.map((row) => row.event_type);

  describe('money that was not moved during a request', () => {
    it('collects it after a confirmation', async () => {
      const id = await confirmWithoutCollecting();
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CONFIRMED',
        saved: 'COLLECTED',
        at_gateway: 'COLLECTED',
      });
      await expectNextCheckIn(id, DAY);
    });

    it('returns it after a cancellation', async () => {
      const id = await bookAndPay();
      await lifecycle.confirm(id);
      jest.spyOn(gateway, 'giveBack').mockRejectedValueOnce(unavailable());
      await lifecycle.cancel(id);
      expect(await stateOf(id)).toMatchObject({ saved: 'COLLECTED' });

      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CANCELLED',
        saved: 'REFUNDED',
        at_gateway: 'REFUNDED',
        next_check: null,
      });
    });

    it('returns it after the hold expired', async () => {
      const id = await bookAndPay();
      await db.query(
        `UPDATE bookings SET expires_at = now() - interval '1 second'`,
      );
      await instances[0]!.get(HoldExpiryService).expireOverdueHolds();

      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'EXPIRED',
        saved: 'RELEASED',
        at_gateway: 'RELEASED',
        next_check: null,
      });
    });

    it('returns it when the customer paid after the booking was cancelled', async () => {
      const id = await bookAndPay();
      await gateway.simulate(await gatewayIdOf(id), 'PENDING');
      await lifecycle.cancel(id);
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({ saved: 'PENDING' });
      await expectNextCheckIn(id, HOUR);

      await gateway.simulate(await gatewayIdOf(id), 'RESERVED');
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        saved: 'RELEASED',
        at_gateway: 'RELEASED',
      });
    });
  });

  it.each(['startPayment', 'confirm', 'cancel'] as const)(
    'returns a late payment that %s finds after the checks have stopped',
    async (request) => {
      const id = await bookAndPay();
      const gatewayId = await gatewayIdOf(id);
      await gateway.simulate(gatewayId, 'PENDING');
      await lifecycle.cancel(id);
      await db.query('UPDATE payments SET next_check_at = NULL');
      await gateway.simulate(gatewayId, 'RESERVED');

      const giveBack = jest
        .spyOn(gateway, 'giveBack')
        .mockRejectedValue(unavailable());
      // Two of the three refuse the request, because the booking has ended.
      await lifecycle[request](id).catch(() => undefined);
      await expectNextCheckIn(id, MINUTE);

      giveBack.mockRestore();
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CANCELLED',
        saved: 'RELEASED',
        at_gateway: 'RELEASED',
      });
    },
  );

  it.each(['unavailable', 'refusing'])(
    'keeps trying to return money, with growing delays, while the gateway is %s',
    async (kind) => {
      const id = await bookAndPay();
      const giveBack = jest
        .spyOn(gateway, 'giveBack')
        .mockRejectedValue(kind === 'unavailable' ? unavailable() : refused());
      await lifecycle.cancel(id);

      for (const [attempts, minutes] of [
        [1, 1],
        [2, 2],
        [3, 4],
      ] as const) {
        await runWhenDue();
        expect(await stateOf(id)).toMatchObject({
          saved: 'RESERVED',
          attempts,
        });
        await expectNextCheckIn(id, minutes * MINUTE);
      }

      giveBack.mockRestore();
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        saved: 'RELEASED',
        next_check: null,
      });
    },
  );

  it('leaves a payment that is not due', async () => {
    const id = await confirmWithoutCollecting();
    await job.reconcile();
    expect(await stateOf(id)).toMatchObject({ saved: 'RESERVED' });
  });

  it('leaves a valid hold alone, and looks again after a minute', async () => {
    const id = await bookAndPay();
    await runWhenDue();
    expect(await stateOf(id)).toMatchObject({ booking: 'PENDING' });
    await expectNextCheckIn(id, MINUTE);
  });

  describe('money that can never be collected', () => {
    it('cancels the booking before its start, and releases the money', async () => {
      const id = await confirmWithoutCollecting();
      jest.spyOn(gateway, 'collect').mockRejectedValueOnce(refused());
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CANCELLED',
        saved: 'RELEASED',
        at_gateway: 'RELEASED',
      });
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.confirmed',
        'booking.cancelled',
      ]);
    });

    it('keeps a booking that has started, and logs an alert once a day', async () => {
      const id = await confirmWithoutCollecting();
      await start(id);
      const giveBack = jest.spyOn(gateway, 'giveBack');
      jest.spyOn(gateway, 'collect').mockRejectedValue(refused());
      for (const count of [1, 2]) {
        await runWhenDue();
        expect(await stateOf(id)).toMatchObject({
          booking: 'CONFIRMED',
          saved: 'RESERVED',
        });
        expect(alerts()).toHaveLength(count);
        expect(alerts().at(-1)).toContain(id);
        await expectNextCheckIn(id, DAY);
      }
      expect(giveBack).not.toHaveBeenCalled();
    });

    it('answers a repeated confirmation with the booking that has started', async () => {
      const id = await confirmWithoutCollecting();
      await start(id);
      jest.spyOn(gateway, 'collect').mockRejectedValue(refused());
      await expect(lifecycle.confirm(id)).resolves.toMatchObject({
        id,
        status: 'CONFIRMED',
      });
      expect(await stateOf(id)).toMatchObject({ saved: 'RESERVED' });
      expect(alerts()).toHaveLength(1);
    });

    it.each(['RELEASED', 'FAILED'] as const)(
      'cancels the booking when the gateway says %s before the start',
      async (status) => {
        const id = await confirmWithoutCollecting();
        await gateway.simulate(await gatewayIdOf(id), status);
        await runWhenDue();
        expect(await stateOf(id)).toMatchObject({
          booking: 'CANCELLED',
          saved: status,
        });
      },
    );

    it('keeps the booking when the gateway says RELEASED after the start, with one alert', async () => {
      const id = await confirmWithoutCollecting();
      await start(id);
      await gateway.simulate(await gatewayIdOf(id), 'RELEASED');
      await runWhenDue();
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CONFIRMED',
        saved: 'RELEASED',
        next_check: null,
      });
      expect(alerts()).toHaveLength(1);
    });

    it('ends the booking in the next check when the first one stopped halfway', async () => {
      const id = await confirmWithoutCollecting();
      await gateway.simulate(await gatewayIdOf(id), 'RELEASED');
      jest
        .spyOn(lifecycle, 'endUnpaid')
        .mockRejectedValueOnce(new Error('connection lost'));
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CONFIRMED',
        saved: 'RESERVED',
      });
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CANCELLED',
        saved: 'RELEASED',
      });
    });

    it('never cancels a booking that another payment has paid for', async () => {
      const id = await bookAndPay();
      const first = await gatewayIdOf(id);
      await gateway.simulate(first, 'FAILED');
      const read = gateway.read.bind(gateway);
      // The customer pays again while the job asks about the declined payment.
      jest.spyOn(gateway, 'read').mockImplementationOnce(async (payment) => {
        const answer = await read(payment);
        await lifecycle.startPayment(id);
        await lifecycle.confirm(id);
        return answer;
      });
      await runWhenDue();
      expect(await stateOf(id)).toMatchObject({
        booking: 'CONFIRMED',
        saved: 'COLLECTED',
      });
      expect(alerts()).toEqual([]);
    });
  });

  it('saves nothing when a collected payment reads as refunded', async () => {
    const id = await bookAndPay();
    await lifecycle.confirm(id);
    await gateway.simulate(await gatewayIdOf(id), 'REFUNDED');
    await runWhenDue();
    expect(await stateOf(id)).toMatchObject({
      booking: 'CONFIRMED',
      saved: 'COLLECTED',
    });
    await expectNextCheckIn(id, DAY);
  });

  it('returns the money when the customer cancels while the job collects', async () => {
    const id = await confirmWithoutCollecting();
    const collect = gateway.collect.bind(gateway);
    jest.spyOn(gateway, 'collect').mockImplementationOnce(async (payment) => {
      jest.spyOn(gateway, 'giveBack').mockRejectedValueOnce(unavailable());
      await lifecycle.cancel(id);
      await collect(payment);
    });
    await runWhenDue();
    // The refund is owed soon, although the job had just collected the money.
    expect(await stateOf(id)).toMatchObject({
      booking: 'CANCELLED',
      saved: 'COLLECTED',
    });
    await expectNextCheckIn(id, MINUTE);

    await runWhenDue();
    expect(await stateOf(id)).toMatchObject({
      saved: 'REFUNDED',
      at_gateway: 'REFUNDED',
    });
  });

  /** Confirmed bookings whose money is only reserved, one after another. */
  const addOwed = async (
    count: number,
    { firstStart = '2031-01-01T00:00:00Z', dueFor = '1 hour' } = {},
  ): Promise<void> => {
    await db.query(
      `WITH booked AS (
         INSERT INTO bookings (resource_id, starts_at, ends_at, status)
         SELECT $1, start, start + interval '1 minute', 'CONFIRMED'
         FROM (
           SELECT $3::timestamptz + make_interval(mins => n) AS start
           FROM generate_series(1, $2::int) AS n
         ) AS times
         RETURNING id
       ), paid AS (
         INSERT INTO payments (booking_id, gateway, gateway_payment_id,
           amount_minor, currency, status, next_check_at)
         SELECT id, 'mock', 'mock_' || id, 10000, 'SAR', 'RESERVED',
           now() - $4::interval
         FROM booked RETURNING gateway_payment_id
       )
       INSERT INTO mock_payments (id, status, amount_minor, currency)
       SELECT gateway_payment_id, 'RESERVED', 10000, 'SAR' FROM paid`,
      [resourceId, count, firstStart, dueFor],
    );
  };

  const countOf = async (status: string): Promise<number> =>
    (
      await db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM payments WHERE status = $1',
        [status],
      )
    ).rows[0]!.count;

  it('collects each payment once when several instances run together', async () => {
    await addOwed(60);
    const collects = instances.map((instance) =>
      jest.spyOn(
        instance.get(MockPaymentGateway, { strict: false }),
        'collect',
      ),
    );
    await Promise.all(
      instances.map((instance) =>
        instance.get(PaymentReconciliationService).reconcile(),
      ),
    );
    expect(await countOf('COLLECTED')).toBe(60);
    const collected = collects.flatMap((spy) => spy.mock.calls.flat());
    expect(collected).toHaveLength(60);
    expect(new Set(collected).size).toBe(60);
  });

  it('still reaches a new payment behind more stuck ones than a run handles', async () => {
    jest.spyOn(gateway, 'collect').mockRejectedValue(refused());
    // They have started, so they stay and wait for a person.
    await addOwed(MAX_CHECKED_PAYMENTS, { firstStart: '2021-01-01T00:00:00Z' });
    await addOwed(1, { dueFor: '1 second' });

    await job.reconcile();
    jest.spyOn(gateway, 'collect').mockRestore();
    expect(await countOf('RESERVED')).toBe(MAX_CHECKED_PAYMENTS + 1);

    await job.reconcile();
    expect(await countOf('COLLECTED')).toBe(1);
    expect(await countOf('RESERVED')).toBe(MAX_CHECKED_PAYMENTS);
  });

  it('runs as a scheduled job', async () => {
    const id = await confirmWithoutCollecting();
    await makeDue();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(secrets)
      .compile();
    const app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
    try {
      await app
        .get(SchedulerRegistry)
        .getCronJob(PAYMENT_RECONCILIATION_JOB.name)
        .fireOnTick();
    } finally {
      await app.close();
    }
    expect(await stateOf(id)).toMatchObject({ saved: 'COLLECTED' });
  });
});
