import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import type { BookingRequest } from '../../src/modules/bookings/interfaces/booking-request.interface';
import {
  BookingBusyError,
  IdempotencyKeyReusedError,
  InvalidBookingTimesError,
  ResourceNotFoundError,
  TimeTakenError,
} from '../../src/modules/bookings/errors/booking.errors';
import { BookingsModule } from '../../src/modules/bookings/bookings.module';
import { BookingsService } from '../../src/modules/bookings/services/bookings.service';
import { OutboxService } from '../../src/modules/outbox/services/outbox.service';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';

const HOLD_MINUTES = 15;
const MINUTE = 60 * 1000;

const at = (time: string): Date => new Date(`2030-01-01T${time}:00Z`);

describe('BookingsService', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let bookings: BookingsService;
  let resourceId: string;
  let userId: string;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [SecretsModule, PrismaModule, BookingsModule],
    })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(
          3000,
          testDatabaseUrl(),
          HOLD_MINUTES,
          'mock',
          testKafkaBrokers(),
        ),
      )
      .compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    bookings = moduleRef.get(BookingsService);
    userId = await createUser();
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  const createUser = async (): Promise<string> =>
    (
      await prisma.client.orm.public.User.create({
        email: `${randomUUID()}@example.com`,
        passwordHash: '!',
      })
    ).id;

  const createResource = async (): Promise<string> =>
    (await prisma.client.orm.public.Resource.create(COURT)).id;

  // A new resource per test keeps tests independent of each other.
  beforeEach(async () => {
    resourceId = await createResource();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const request = (change: Partial<BookingRequest> = {}): BookingRequest => ({
    userId,
    resourceId,
    idempotencyKey: randomUUID(),
    startsAt: at('10:00'),
    endsAt: at('11:00'),
    ...change,
  });

  /** Saves a booking directly, with a hold that lapses after some minutes. */
  const saveHold = (
    minutesLeft: number,
    change: { status?: 'PENDING' | 'CONFIRMED'; hour?: number } = {},
  ) => {
    const { status = 'PENDING', hour = 10 } = change;
    return prisma.client.orm.public.Booking.create({
      userId,
      resourceId,
      startsAt: new Date(Date.UTC(2030, 0, 1, hour)),
      endsAt: new Date(Date.UTC(2030, 0, 1, hour + 1)),
      status,
      expiresAt: new Date(Date.now() + minutesLeft * MINUTE),
    });
  };

  const savedBookings = (resource = resourceId) =>
    prisma.client.orm.public.Booking.where({ resourceId: resource }).all();

  const statusOf = async (id: string) =>
    (await prisma.client.orm.public.Booking.where({ id }).first())?.status;

  const eventsOf = (bookingId: string) =>
    prisma.client.orm.public.OutboxEvent.where({
      aggregateId: bookingId,
    }).all();

  it('holds the time and records one event', async () => {
    const before = Date.now();
    const { booking, created } = await bookings.create(request());

    expect(created).toBe(true);
    expect(booking).toMatchObject({ resourceId, status: 'PENDING' });
    // The database and this process may disagree slightly about the time.
    const hold = booking.expiresAt!.getTime() - before;
    expect(Math.abs(hold - HOLD_MINUTES * MINUTE)).toBeLessThan(MINUTE);
    expect(await savedBookings()).toEqual([booking]);
    expect(await eventsOf(booking.id)).toMatchObject([
      {
        resourceId,
        aggregateType: 'booking',
        eventType: 'booking.created',
        published: false,
        payload: {
          bookingId: booking.id,
          resourceId,
          startsAt: '2030-01-01T10:00:00.000Z',
          endsAt: '2030-01-01T11:00:00.000Z',
          status: 'PENDING',
          expiresAt: booking.expiresAt!.toISOString(),
        },
      },
    ]);
  });

  it('ends the hold when the booking starts, if that is sooner', async () => {
    const startsAt = new Date(Date.now() + 5 * MINUTE);
    const { booking } = await bookings.create(
      request({ startsAt, endsAt: new Date(startsAt.getTime() + MINUTE) }),
    );
    expect(booking.expiresAt).toEqual(startsAt);
  });

  it('refuses an unknown resource', async () => {
    await expect(
      bookings.create(request({ resourceId: randomUUID() })),
    ).rejects.toThrow(ResourceNotFoundError);
  });

  it('refuses a start in the past', async () => {
    const startsAt = new Date(Date.now() - 10 * MINUTE);
    const endsAt = new Date(Date.now() + 10 * MINUTE);
    await expect(
      bookings.create(request({ startsAt, endsAt })),
    ).rejects.toThrow(InvalidBookingTimesError);
  });

  it('saves nothing when the event cannot be recorded', async () => {
    jest
      .spyOn(moduleRef.get(OutboxService), 'record')
      .mockRejectedValue(new Error('outbox failed'));
    await expect(bookings.create(request())).rejects.toThrow('outbox failed');
    expect(await savedBookings()).toEqual([]);
  });

  describe('simultaneous requests', () => {
    it('lets exactly one of 20 clients book the same time', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 20 }, () => bookings.create(request())),
      );
      const errors = results.flatMap((result) =>
        result.status === 'rejected' ? [result.reason as unknown] : [],
      );
      expect(errors).toHaveLength(19);
      for (const error of errors) expect(error).toBeInstanceOf(TimeTakenError);

      const saved = await savedBookings();
      expect(saved).toHaveLength(1);
      expect(await eventsOf(saved[0]!.id)).toHaveLength(1);
    });

    it('gives 20 copies of one request the same booking', async () => {
      const same = request();
      const results = await Promise.all(
        Array.from({ length: 20 }, () => bookings.create(same)),
      );
      expect(new Set(results.map(({ booking }) => booking.id)).size).toBe(1);
      expect(results.filter(({ created }) => created)).toHaveLength(1);
      expect(await savedBookings()).toHaveLength(1);
      expect(await eventsOf(results[0]!.booking.id)).toHaveLength(1);
    });

    it('accepts one key on only one of two resources', async () => {
      const first = request();
      const second = { ...first, resourceId: await createResource() };
      const results = await Promise.allSettled([
        bookings.create(first),
        bookings.create(second),
      ]);
      const failures = results.filter((result) => result.status === 'rejected');
      expect(failures).toHaveLength(1);
      expect(failures[0]!.reason).toBeInstanceOf(IdempotencyKeyReusedError);
    });

    it('lets exactly one of two users book the same time', async () => {
      const other = await createUser();
      const results = await Promise.allSettled([
        bookings.create(request()),
        bookings.create(request({ userId: other })),
      ]);
      const failures = results.filter((result) => result.status === 'rejected');
      expect(failures).toHaveLength(1);
      expect(failures[0]!.reason).toBeInstanceOf(TimeTakenError);
      expect(await savedBookings()).toHaveLength(1);
    });

    it('accepts one key from two users at the same moment', async () => {
      const first = request();
      const second = {
        ...first,
        userId: await createUser(),
        resourceId: await createResource(),
      };
      const results = await Promise.all([
        bookings.create(first),
        bookings.create(second),
      ]);
      expect(results.map(({ created }) => created)).toEqual([true, true]);
      expect(results.map(({ booking }) => booking.userId)).toEqual([
        userId,
        second.userId,
      ]);
    });

    it('reports a busy resource when the lock takes too long', async () => {
      await prisma.client.transaction(async (holder) => {
        await holder.orm.public.Resource.where({ id: resourceId })
          .forNoKeyUpdate()
          .first();
        await expect(bookings.create(request())).rejects.toThrow(
          BookingBusyError,
        );
      });
      await expect(bookings.create(request())).resolves.toMatchObject({
        created: true,
      });
    });
  });

  describe('repeated requests', () => {
    it('returns the original booking', async () => {
      const same = request();
      const { booking } = await bookings.create(same);
      expect(await bookings.create(same)).toEqual({ booking, created: false });
      expect(await eventsOf(booking.id)).toHaveLength(1);
    });

    it('returns the original booking after its start has passed', async () => {
      const startsAt = new Date(Date.now() - 20 * MINUTE);
      const endsAt = new Date(Date.now() + 20 * MINUTE);
      const same = request({ startsAt, endsAt });
      const original = await prisma.client.orm.public.Booking.create({
        ...same,
        status: 'CONFIRMED',
      });
      expect(await bookings.create(same)).toEqual({
        booking: original,
        created: false,
      });
    });

    it('refuses the key with another time or another resource', async () => {
      const original = request();
      await bookings.create(original);
      const changes = [
        { startsAt: at('12:00'), endsAt: at('13:00') },
        { resourceId: await createResource() },
      ];
      for (const change of changes) {
        await expect(
          bookings.create({ ...original, ...change }),
        ).rejects.toThrow(IdempotencyKeyReusedError);
      }
    });

    it('never returns the booking of another user with the same key', async () => {
      const original = request();
      const { booking } = await bookings.create(original);
      const copy = { ...original, userId: await createUser() };
      await expect(bookings.create(copy)).rejects.toThrow(TimeTakenError);

      const later = await bookings.create({
        ...copy,
        startsAt: at('12:00'),
        endsAt: at('13:00'),
      });
      expect(later.created).toBe(true);
      expect(later.booking.id).not.toBe(booking.id);
      // Each user's key still finds their own booking.
      expect(await bookings.create(original)).toEqual({
        booking,
        created: false,
      });
    });

    it('does not remember the key of a refused request', async () => {
      const blocker = await saveHold(5);
      const refused = request();
      await expect(bookings.create(refused)).rejects.toThrow(TimeTakenError);
      await prisma.client.orm.public.Booking.where({
        id: blocker.id,
      }).updateFirst({ status: 'CANCELLED' });
      await expect(bookings.create(refused)).resolves.toMatchObject({
        created: true,
      });
    });
  });

  describe('expired holds', () => {
    it('gives the time of an expired hold to a new booking', async () => {
      const expired = await saveHold(-1);
      const { booking } = await bookings.create(request());

      expect(booking.id).not.toBe(expired.id);
      expect(await statusOf(expired.id)).toBe('EXPIRED');
      expect(await eventsOf(expired.id)).toMatchObject([
        { eventType: 'booking.expired', payload: { status: 'EXPIRED' } },
      ]);
    });

    it('numbers the release of a hold before the booking that replaces it', async () => {
      const expired = await saveHold(-1);
      const { booking } = await bookings.create(request());

      const [released] = await eventsOf(expired.id);
      const [created] = await eventsOf(booking.id);
      expect(released!.sequence).toBeLessThan(created!.sequence);
    });

    it.each([
      ['an active hold', 5, 'PENDING'],
      ['a confirmed booking whose hold time passed', -1, 'CONFIRMED'],
    ] as const)('keeps %s', async (_name, minutesLeft, status) => {
      const blocker = await saveHold(minutesLeft, { status });
      await expect(bookings.create(request())).rejects.toThrow(TimeTakenError);
      expect(await statusOf(blocker.id)).toBe(status);
      expect(await eventsOf(blocker.id)).toEqual([]);
    });

    it('leaves expired holds at other times alone', async () => {
      const before = await saveHold(-1, { hour: 9 });
      const after = await saveHold(-1, { hour: 11 });
      await bookings.create(request());
      expect(await statusOf(before.id)).toBe('PENDING');
      expect(await statusOf(after.id)).toBe('PENDING');
    });

    it('releases nothing when the booking is refused', async () => {
      const expired = await saveHold(-1, { hour: 10 });
      await saveHold(5, { hour: 11 });
      await expect(
        bookings.create(request({ endsAt: at('12:00') })),
      ).rejects.toThrow(TimeTakenError);
      expect(await statusOf(expired.id)).toBe('PENDING');
      expect(await eventsOf(expired.id)).toEqual([]);
    });
  });
});
