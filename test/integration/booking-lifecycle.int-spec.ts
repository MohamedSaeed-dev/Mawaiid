import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import { BookingsModule } from '../../src/modules/bookings/bookings.module';
import {
  BookingCancelledError,
  BookingNotFoundError,
  BookingStartedError,
  HoldExpiredError,
  PaymentNotCompletedError,
  PaymentUnavailableError,
} from '../../src/modules/bookings/errors/booking.errors';
import { BookingLifecycleService } from '../../src/modules/bookings/services/booking-lifecycle.service';
import { BookingsService } from '../../src/modules/bookings/services/bookings.service';
import { OutboxService } from '../../src/modules/outbox/services/outbox.service';
import {
  PaymentGatewayUnavailableError,
  PaymentRefusedError,
} from '../../src/modules/payments/errors/payment.errors';
import { MockPaymentGateway } from '../../src/modules/payments/services/mock-payment-gateway.service';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';
import { createUser } from './users';

const MINUTE = 60 * 1000;
const at = (time: string): Date => new Date(`2030-01-01T${time}:00Z`);

describe('BookingLifecycleService', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let bookings: BookingsService;
  let lifecycle: BookingLifecycleService;
  let gateway: MockPaymentGateway;
  let db: Client;
  let resourceId: string;
  let userId: string;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [SecretsModule, PrismaModule, BookingsModule],
    })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, testDatabaseUrl(), 15, 'mock', testKafkaBrokers()),
      )
      .compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    bookings = moduleRef.get(BookingsService);
    lifecycle = moduleRef.get(BookingLifecycleService);
    gateway = moduleRef.get(MockPaymentGateway, { strict: false });
    db = new Client({ connectionString: testDatabaseUrl() });
    await db.connect();
    userId = await createUser(db);
  });

  afterAll(async () => {
    await db.end();
    await moduleRef.close();
  });

  beforeEach(async () => {
    resourceId = (await prisma.client.orm.public.Resource.create(COURT)).id;
    // Gateway problems are logged, and these tests cause many on purpose.
    jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const book = async (): Promise<string> => {
    const { booking } = await bookings.create({
      userId,
      resourceId,
      idempotencyKey: randomUUID(),
      startsAt: at('10:00'),
      endsAt: at('11:00'),
    });
    return booking.id;
  };

  /** The mock reserves the amount as soon as the payment starts. */
  const bookAndPay = async (): Promise<string> => {
    const id = await book();
    await lifecycle.startPayment(id, userId);
    return id;
  };

  const bookAndConfirm = async (): Promise<string> => {
    const id = await bookAndPay();
    await lifecycle.confirm(id, userId);
    return id;
  };

  const change = async (
    id: string,
    values: { expiresAt?: Date; startsAt?: Date },
  ): Promise<void> => {
    await prisma.client.orm.public.Booking.where({ id }).updateAll(values);
  };

  const letHoldLapse = (id: string) =>
    change(id, { expiresAt: new Date(Date.now() - MINUTE) });

  const savedBooking = async (id: string) =>
    (await prisma.client.orm.public.Booking.where({ id }).first())!;

  const paymentsOf = (bookingId: string) =>
    prisma.client.orm.public.Payment.where({ bookingId })
      .orderBy((payment) => payment.id.asc())
      .all();

  /** The saved status and the gateway's own, which must agree. */
  const moneyOf = async (bookingId: string) => {
    const payment = (await paymentsOf(bookingId)).at(-1)!;
    const { status } = await gateway.read(payment.gatewayPaymentId!);
    return { saved: payment.status, atGateway: status };
  };
  const both = (status: string) => ({ saved: status, atGateway: status });

  const eventsOf = async (aggregateId: string): Promise<string[]> =>
    (
      await prisma.client.orm.public.OutboxEvent.where({ aggregateId })
        .orderBy((event) => event.id.asc())
        .all()
    ).map(({ eventType }) => eventType);

  const simulate = async (
    bookingId: string,
    status: Parameters<MockPaymentGateway['simulate']>[1],
  ): Promise<void> => {
    const payment = (await paymentsOf(bookingId)).at(-1)!;
    await gateway.simulate(payment.gatewayPaymentId!, status);
  };

  /**
   * Starts the calls while another transaction holds the resource, each once
   * the one before it waits for the lock. They then run in exactly this order.
   */
  const inOrder = async <Results extends unknown[]>(
    ...calls: { [Index in keyof Results]: () => Promise<Results[Index]> }
  ) => {
    const holder = new Client({ connectionString: testDatabaseUrl() });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT FROM resources WHERE id = $1 FOR UPDATE', [
        resourceId,
      ]);
      const running: Promise<unknown>[] = [];
      for (const call of calls) {
        running.push(call());
        // Handled below, and not an unhandled rejection until then.
        running.at(-1)!.catch(() => undefined);
        await waitForQueue(holder, running.length);
      }
      await holder.query('COMMIT');
      return await Promise.allSettled(running);
    } finally {
      await holder.end();
    }
  };

  const waitForQueue = async (holder: Client, length: number) => {
    const pid = (holder as Client & { processID: number }).processID;
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows } = await db.query<{ waiting: number }>(
        `WITH RECURSIVE queue (pid) AS (
           SELECT $1::int
           UNION
           SELECT a.pid FROM pg_stat_activity a, queue q
           WHERE a.datname = current_database()
             AND q.pid = ANY (pg_blocking_pids(a.pid))
         )
         SELECT count(*)::int - 1 AS waiting FROM queue`,
        [pid],
      );
      if (rows[0]!.waiting >= length) return;
      await wait(10);
    }
    throw new Error('The call never waited for the resource');
  };

  const unavailable = () => new PaymentGatewayUnavailableError();

  describe('startPayment', () => {
    it('saves a payment with the price of the resource', async () => {
      const id = await book();
      const { payment, created } = await lifecycle.startPayment(id, userId);
      expect(created).toBe(true);
      expect(payment).toMatchObject({
        bookingId: id,
        gateway: 'mock',
        gatewayPaymentId: expect.any(String),
        amountMinor: COURT.priceMinor,
        currency: COURT.currency,
        status: 'PENDING',
      });
      expect(await paymentsOf(id)).toEqual([payment]);
    });

    it('gives 20 simultaneous requests the same payment', async () => {
      const id = await book();
      const results = await Promise.all(
        Array.from({ length: 20 }, () => lifecycle.startPayment(id, userId)),
      );
      expect(new Set(results.map(({ payment }) => payment.id)).size).toBe(1);
      expect(results.filter(({ created }) => created)).toHaveLength(1);
      expect(await paymentsOf(id)).toHaveLength(1);
    });

    it('starts a new payment after a declined one', async () => {
      const id = await bookAndPay();
      await simulate(id, 'FAILED');
      expect(await lifecycle.startPayment(id, userId)).toMatchObject({
        created: true,
      });
      expect((await paymentsOf(id)).map(({ status }) => status)).toEqual([
        'FAILED',
        'PENDING',
      ]);
      await expect(lifecycle.confirm(id, userId)).resolves.toMatchObject({
        status: 'CONFIRMED',
      });
    });

    it('finishes a payment that never reached the gateway', async () => {
      const id = await book();
      jest.spyOn(gateway, 'start').mockRejectedValueOnce(unavailable());
      await expect(lifecycle.startPayment(id, userId)).rejects.toThrow(
        PaymentUnavailableError,
      );
      expect(await paymentsOf(id)).toMatchObject([{ gatewayPaymentId: null }]);

      const { payment, created } = await lifecycle.startPayment(id, userId);
      expect(created).toBe(false);
      expect(payment.gatewayPaymentId).toEqual(expect.any(String));
      expect(await paymentsOf(id)).toHaveLength(1);
    });

    it('reports a payment that the gateway refuses to start', async () => {
      const id = await book();
      jest
        .spyOn(gateway, 'start')
        .mockRejectedValueOnce(new PaymentRefusedError('no'));
      await expect(lifecycle.startPayment(id, userId)).rejects.toMatchObject({
        constructor: PaymentNotCompletedError,
        paymentStatus: 'FAILED',
      });
    });

    it('returns the payment of a confirmed booking', async () => {
      const id = await bookAndConfirm();
      expect(await lifecycle.startPayment(id, userId)).toMatchObject({
        created: false,
        payment: { status: 'COLLECTED' },
      });
    });

    it('refuses an expired hold', async () => {
      const id = await book();
      await letHoldLapse(id);
      await expect(lifecycle.startPayment(id, userId)).rejects.toThrow(
        HoldExpiredError,
      );
      expect(await paymentsOf(id)).toEqual([]);
    });

    it('refuses a cancelled booking', async () => {
      const id = await book();
      await lifecycle.cancel(id, userId);
      await expect(lifecycle.startPayment(id, userId)).rejects.toThrow(
        BookingCancelledError,
      );
    });
  });

  describe('confirm', () => {
    it('confirms a paid hold, collects the money and records one event', async () => {
      const id = await bookAndPay();
      const booking = await lifecycle.confirm(id, userId);
      expect(booking).toMatchObject({ status: 'CONFIRMED', expiresAt: null });
      expect(await savedBooking(id)).toEqual(booking);
      expect(await moneyOf(id)).toEqual(both('COLLECTED'));
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.confirmed',
      ]);
    });

    it('confirms once for 20 simultaneous requests', async () => {
      const id = await bookAndPay();
      const results = await Promise.all(
        Array.from({ length: 20 }, () => lifecycle.confirm(id, userId)),
      );
      for (const { status } of results) expect(status).toBe('CONFIRMED');
      expect(await moneyOf(id)).toEqual(both('COLLECTED'));
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.confirmed',
      ]);
    });

    it('refuses a hold without a payment', async () => {
      const id = await book();
      await expect(lifecycle.confirm(id, userId)).rejects.toMatchObject({
        constructor: PaymentNotCompletedError,
        paymentStatus: null,
      });
      expect((await savedBooking(id)).status).toBe('PENDING');
    });

    it.each(['PENDING', 'FAILED'] as const)(
      'refuses a hold whose payment is %s',
      async (status) => {
        const id = await bookAndPay();
        await simulate(id, status);
        await expect(lifecycle.confirm(id, userId)).rejects.toMatchObject({
          constructor: PaymentNotCompletedError,
          paymentStatus: status,
        });
        expect((await savedBooking(id)).status).toBe('PENDING');
        expect(await moneyOf(id)).toEqual(both(status));
      },
    );

    it('refuses an expired hold and returns the money', async () => {
      const id = await bookAndPay();
      await letHoldLapse(id);
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        HoldExpiredError,
      );
      expect((await savedBooking(id)).status).toBe('EXPIRED');
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
      // A repeat answers the same and records nothing new.
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        HoldExpiredError,
      );
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.expired',
      ]);
    });

    it('refuses an expired hold that nobody paid for', async () => {
      const id = await book();
      await letHoldLapse(id);
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        HoldExpiredError,
      );
    });

    it('returns money that was paid after the booking was cancelled', async () => {
      const id = await bookAndPay();
      await simulate(id, 'PENDING');
      await lifecycle.cancel(id, userId);
      await simulate(id, 'RESERVED');
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        BookingCancelledError,
      );
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
    });

    it('returns money that does not match the price', async () => {
      const id = await bookAndPay();
      jest.spyOn(gateway, 'read').mockResolvedValueOnce({
        status: 'RESERVED',
        amountMinor: 1,
        currency: 'SAR',
      });
      await expect(lifecycle.confirm(id, userId)).rejects.toMatchObject({
        constructor: PaymentNotCompletedError,
        paymentStatus: 'RELEASED',
      });
      expect((await savedBooking(id)).status).toBe('PENDING');
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
    });

    it('changes nothing while the gateway cannot be reached', async () => {
      const id = await bookAndPay();
      jest.spyOn(gateway, 'read').mockRejectedValueOnce(unavailable());
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        PaymentUnavailableError,
      );
      expect((await savedBooking(id)).status).toBe('PENDING');
      await expect(lifecycle.confirm(id, userId)).resolves.toBeDefined();
    });

    it('keeps the booking when collecting fails for a while', async () => {
      const id = await bookAndPay();
      jest.spyOn(gateway, 'collect').mockRejectedValueOnce(unavailable());
      await expect(lifecycle.confirm(id, userId)).resolves.toMatchObject({
        status: 'CONFIRMED',
      });
      expect(await moneyOf(id)).toEqual(both('RESERVED'));

      await lifecycle.confirm(id, userId);
      expect(await moneyOf(id)).toEqual(both('COLLECTED'));
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.confirmed',
      ]);
    });

    it('cancels the booking when collecting is refused for good', async () => {
      const id = await bookAndPay();
      jest
        .spyOn(gateway, 'collect')
        .mockRejectedValueOnce(new PaymentRefusedError('no'));
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        PaymentNotCompletedError,
      );
      expect((await savedBooking(id)).status).toBe('CANCELLED');
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.confirmed',
        'booking.cancelled',
      ]);
    });

    it('saves nothing when the event cannot be recorded', async () => {
      const id = await bookAndPay();
      jest
        .spyOn(moduleRef.get(OutboxService, { strict: false }), 'record')
        .mockRejectedValueOnce(new Error('outbox failed'));
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        'outbox failed',
      );
      expect((await savedBooking(id)).status).toBe('PENDING');
      expect(await moneyOf(id)).toMatchObject({ atGateway: 'RESERVED' });
    });
  });

  describe('cancel', () => {
    it('cancels an unpaid hold, and can be repeated', async () => {
      const id = await book();
      await expect(lifecycle.cancel(id, userId)).resolves.toMatchObject({
        status: 'CANCELLED',
      });
      await expect(lifecycle.cancel(id, userId)).resolves.toMatchObject({
        status: 'CANCELLED',
      });
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.cancelled',
      ]);
      // The time is free again.
      await expect(book()).resolves.toBeDefined();
    });

    it('releases the money of a paid hold', async () => {
      const id = await bookAndPay();
      await lifecycle.cancel(id, userId);
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
    });

    it('refunds a confirmed booking', async () => {
      const id = await bookAndConfirm();
      await lifecycle.cancel(id, userId);
      expect(await moneyOf(id)).toEqual(both('REFUNDED'));
    });

    it('refuses a confirmed booking that has started', async () => {
      const id = await bookAndConfirm();
      await change(id, { startsAt: new Date(Date.now() - MINUTE) });
      await expect(lifecycle.cancel(id, userId)).rejects.toThrow(
        BookingStartedError,
      );
      expect((await savedBooking(id)).status).toBe('CONFIRMED');
      expect(await moneyOf(id)).toEqual(both('COLLECTED'));
    });

    it('refuses an expired hold and returns the money', async () => {
      const id = await bookAndPay();
      await letHoldLapse(id);
      await expect(lifecycle.cancel(id, userId)).rejects.toThrow(
        HoldExpiredError,
      );
      expect((await savedBooking(id)).status).toBe('EXPIRED');
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
    });

    it('returns the money on a repeat when the gateway failed before', async () => {
      const id = await bookAndConfirm();
      jest.spyOn(gateway, 'giveBack').mockRejectedValueOnce(unavailable());
      await expect(lifecycle.cancel(id, userId)).resolves.toMatchObject({
        status: 'CANCELLED',
      });
      expect(await moneyOf(id)).toEqual(both('COLLECTED'));

      await lifecycle.cancel(id, userId);
      expect(await moneyOf(id)).toEqual(both('REFUNDED'));
    });
  });

  describe('a gateway that charges at once', () => {
    it('confirms without collecting again, and refunds', async () => {
      const id = await bookAndPay();
      await simulate(id, 'COLLECTED');
      const collect = jest.spyOn(gateway, 'collect');
      await lifecycle.confirm(id, userId);
      expect(collect).not.toHaveBeenCalled();
      expect(await moneyOf(id)).toEqual(both('COLLECTED'));
      await lifecycle.cancel(id, userId);
      expect(await moneyOf(id)).toEqual(both('REFUNDED'));
    });

    it('refunds a customer who paid too late', async () => {
      const id = await bookAndPay();
      await simulate(id, 'COLLECTED');
      await letHoldLapse(id);
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        HoldExpiredError,
      );
      expect(await moneyOf(id)).toEqual(both('REFUNDED'));
    });
  });

  describe('the next check of a payment', () => {
    /** Pretends that the payment was checked before, and is not due for long. */
    const postpone = (bookingId: string) =>
      db.query(
        `UPDATE payments SET next_check_at = now() + interval '1 day',
           check_attempts = 3 WHERE booking_id = $1`,
        [bookingId],
      );

    const nextCheckOf = async (bookingId: string) => {
      const { rows } = await db.query<{ seconds: number; attempts: number }>(
        `SELECT extract(epoch FROM next_check_at - clock_timestamp())::float8
           AS seconds, check_attempts AS attempts
         FROM payments WHERE booking_id = $1 ORDER BY id DESC LIMIT 1`,
        [bookingId],
      );
      return rows[0]!;
    };

    const expectSoon = async (bookingId: string) => {
      const { seconds, attempts } = await nextCheckOf(bookingId);
      expect(seconds).toBeGreaterThan(30);
      expect(seconds).toBeLessThanOrEqual(60);
      expect(attempts).toBe(0);
    };

    it('is one minute after the payment is created', async () => {
      await expectSoon(await bookAndPay());
    });

    it('is one minute after a confirmation that could not collect', async () => {
      const id = await bookAndPay();
      await postpone(id);
      jest.spyOn(gateway, 'collect').mockRejectedValueOnce(unavailable());
      await lifecycle.confirm(id, userId);
      await expectSoon(id);
    });

    it('is one minute after a cancellation that could not refund', async () => {
      const id = await bookAndConfirm();
      await postpone(id);
      jest.spyOn(gateway, 'giveBack').mockRejectedValueOnce(unavailable());
      await lifecycle.cancel(id, userId);
      await expectSoon(id);
    });

    it('is one minute after a new booking expires the hold', async () => {
      const id = await bookAndPay();
      await postpone(id);
      await letHoldLapse(id);
      await book();
      expect((await savedBooking(id)).status).toBe('EXPIRED');
      await expectSoon(id);
    });

    it('stays as it was when the booking does not change', async () => {
      const id = await bookAndPay();
      await postpone(id);
      jest
        .spyOn(moduleRef.get(OutboxService, { strict: false }), 'record')
        .mockRejectedValueOnce(new Error('outbox failed'));
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        'outbox failed',
      );
      expect(await nextCheckOf(id)).toMatchObject({ attempts: 3 });

      await lifecycle.confirm(id, userId);
      await postpone(id);
      await lifecycle.confirm(id, userId);
      expect(await nextCheckOf(id)).toMatchObject({ attempts: 3 });
    });
  });

  describe('races', () => {
    it.each(['confirms', 'books'] as const)(
      'gives the time of an expired hold to the new booking when the late customer %s first',
      async (first) => {
        const id = await bookAndPay();
        await letHoldLapse(id);
        const confirm = () => lifecycle.confirm(id, userId);
        const calls = first === 'confirms' ? [confirm, book] : [book, confirm];
        const results = await inOrder<unknown[]>(...calls);
        const [late, created] =
          first === 'confirms' ? results : [...results].reverse();

        expect(late).toMatchObject({
          status: 'rejected',
          reason: expect.any(HoldExpiredError),
        });
        expect(created!.status).toBe('fulfilled');
        expect((await savedBooking(id)).status).toBe('EXPIRED');
        expect(await moneyOf(id)).toEqual(both('RELEASED'));
        expect(await eventsOf(id)).toEqual([
          'booking.created',
          'booking.expired',
        ]);
      },
    );

    it('confirms and then cancels: the booking ends cancelled and the money returns', async () => {
      const id = await bookAndPay();
      const [, cancelled] = await inOrder(
        () => lifecycle.confirm(id, userId),
        () => lifecycle.cancel(id, userId),
      );
      expect(cancelled!.status).toBe('fulfilled');
      expect((await savedBooking(id)).status).toBe('CANCELLED');
      const { saved, atGateway } = await moneyOf(id);
      expect(saved).toBe(atGateway);
      expect(['RELEASED', 'REFUNDED']).toContain(saved);
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.confirmed',
        'booking.cancelled',
      ]);
    });

    it('cancels and then confirms: the confirmation is refused', async () => {
      const id = await bookAndPay();
      const [cancelled, confirmed] = await inOrder(
        () => lifecycle.cancel(id, userId),
        () => lifecycle.confirm(id, userId),
      );
      expect(cancelled!.status).toBe('fulfilled');
      expect(confirmed).toMatchObject({
        status: 'rejected',
        reason: expect.any(BookingCancelledError),
      });
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
    });

    it('cancels before the money is collected: collecting then fails', async () => {
      const id = await bookAndPay();
      const collect = gateway.collect.bind(gateway);
      jest.spyOn(gateway, 'collect').mockImplementationOnce(async (payment) => {
        await lifecycle.cancel(id, userId);
        return collect(payment);
      });
      await expect(lifecycle.confirm(id, userId)).rejects.toThrow(
        BookingCancelledError,
      );
      expect(await moneyOf(id)).toEqual(both('RELEASED'));
      expect(await eventsOf(id)).toEqual([
        'booking.created',
        'booking.confirmed',
        'booking.cancelled',
      ]);
    });

    it('cancels before "collected" is saved: the refund stays visible', async () => {
      const id = await bookAndPay();
      const collect = gateway.collect.bind(gateway);
      jest.spyOn(gateway, 'collect').mockImplementationOnce(async (payment) => {
        await collect(payment);
        await lifecycle.cancel(id, userId);
      });
      await lifecycle.confirm(id, userId);
      expect((await savedBooking(id)).status).toBe('CANCELLED');
      expect(await moneyOf(id)).toEqual(both('REFUNDED'));
    });

    it('lets others book the resource while a gateway is slow', async () => {
      const id = await bookAndPay();
      const during: string[] = [];
      for (const operation of ['read', 'collect'] as const) {
        const original = gateway[operation].bind(gateway) as (
          payment: string,
        ) => Promise<never>;
        jest
          .spyOn(gateway, operation)
          .mockImplementationOnce(async (payment) => {
            await bookings.create({
              userId,
              resourceId,
              idempotencyKey: randomUUID(),
              startsAt: at(operation === 'read' ? '12:00' : '13:00'),
              endsAt: at(operation === 'read' ? '13:00' : '14:00'),
            });
            during.push(operation);
            return original(payment);
          });
      }
      await lifecycle.confirm(id, userId);
      expect(during).toEqual(['read', 'collect']);
    });
  });

  it.each(['startPayment', 'confirm', 'cancel'] as const)(
    '%s refuses an unknown booking',
    async (action) => {
      await expect(lifecycle[action](randomUUID(), userId)).rejects.toThrow(
        BookingNotFoundError,
      );
    },
  );
});
