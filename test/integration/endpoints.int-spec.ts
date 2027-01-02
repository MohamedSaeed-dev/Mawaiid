import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import {
  badRequestSchema,
  conflictSchema,
  forbiddenSchema,
  internalErrorSchema,
  notFoundSchema,
  refusedSchema,
  unauthorizedSchema,
  unavailableSchema,
  unprocessableSchema,
} from '../../src/common/dtos/error-envelope.dto';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { PaymentGatewayUnavailableError } from '../../src/modules/payments/errors/payment.errors';
import { MockPaymentGateway } from '../../src/modules/payments/services/mock-payment-gateway.service';
import { ResourcesService } from '../../src/modules/resources/services/resources.service';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';
import { signInAs } from './sign-in';

describe('HTTP endpoints', () => {
  let app: NestNodeApplication;
  let prisma: PrismaService;
  let resourceId: string;
  let signedIn: { authorization: string };
  let asAdmin: { authorization: string };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, testDatabaseUrl(), 15, 'mock', testKafkaBrokers()),
      )
      .compile();
    app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
    prisma = app.get(PrismaService);
    signedIn = (await signInAs(app, 'CUSTOMER')).headers;
    asAdmin = (await signInAs(app, 'ADMIN')).headers;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const resource = await prisma.client.orm.public.Resource.create(COURT);
    resourceId = resource.id;
  });

  const post = (
    url: string,
    payload: object,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { ...signedIn, ...headers },
    });

  const get = (url: string) =>
    app.inject({ method: 'GET', url, headers: signedIn });

  const book = (change: object = {}, key: string = randomUUID()) =>
    post(
      '/bookings',
      {
        resourceId,
        startsAt: '2030-01-01T13:00:00+03:00',
        endsAt: '2030-01-01T11:00:00Z',
        ...change,
      },
      { 'idempotency-key': key },
    );

  /** Makes a hold and returns its id. */
  const hold = async (change: object = {}): Promise<string> =>
    (await book(change)).json().data.id;

  const holdAndPay = async (change: object = {}): Promise<string> => {
    const id = await hold(change);
    await post(`/bookings/${id}/payments`, {});
    return id;
  };

  const holdAndConfirm = async (change: object = {}): Promise<string> => {
    const id = await holdAndPay(change);
    await post(`/bookings/${id}/confirm`, {});
    return id;
  };

  const save = async (
    id: string,
    values: { expiresAt?: Date; startsAt?: Date },
  ): Promise<void> => {
    await prisma.client.orm.public.Booking.where({ id }).updateAll(values);
  };

  const past = new Date('2020-01-01T10:00:00Z');

  describe('POST /resources', () => {
    it('creates a resource for an admin', async () => {
      const response = await post(
        '/resources',
        { ...COURT, name: ' Court 1 ' },
        asAdmin,
      );
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        success: true,
        statusCode: 201,
        data: {
          id: expect.any(String),
          name: 'Court 1',
          priceMinor: 10000,
          currency: 'SAR',
          createdAt: expect.any(String),
        },
      });
    });

    it('answers 400 for an invalid name', async () => {
      const response = await post(
        '/resources',
        { ...COURT, name: '' },
        asAdmin,
      );
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [{ field: 'name', message: expect.any(String) }],
      });
    });

    it('answers 403 to a customer and creates nothing', async () => {
      const name = randomUUID();
      const response = await post('/resources', { ...COURT, name });
      expect(response.statusCode).toBe(403);
      forbiddenSchema.parse(response.json());
      expect(
        await prisma.client.orm.public.Resource.where({ name }).first(),
      ).toBeNull();
    });

    it('answers 403 to a customer before it looks at the body', async () => {
      const response = await post('/resources', {});
      expect(response.statusCode).toBe(403);
      forbiddenSchema.parse(response.json());
    });

    it('answers 401 without a token', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/resources',
        payload: COURT,
      });
      expect(response.statusCode).toBe(401);
      unauthorizedSchema.parse(response.json());
    });
  });

  describe('POST /bookings', () => {
    it('answers 201 with the booking and no internal fields', async () => {
      const response = await book();
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        success: true,
        statusCode: 201,
        data: {
          id: expect.any(String),
          resourceId,
          startsAt: '2030-01-01T10:00:00.000Z',
          endsAt: '2030-01-01T11:00:00.000Z',
          status: 'PENDING',
          expiresAt: expect.any(String),
          createdAt: expect.any(String),
        },
      });
    });

    it('answers 200 with the same booking for a repeated request', async () => {
      const key = randomUUID();
      const first = await book({}, key);
      const second = await book({}, key);
      expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
      expect(second.json()).toEqual({ ...first.json(), statusCode: 200 });
    });

    it('answers 400 without an idempotency key', async () => {
      const response = await post('/bookings', {
        resourceId,
        startsAt: '2030-01-01T10:00:00Z',
        endsAt: '2030-01-01T11:00:00Z',
      });
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [{ field: 'idempotency-key', message: expect.any(String) }],
      });
    });

    it.each([
      ['a time without an offset', { startsAt: '2030-01-01T10:00:00' }],
      ['an end before the start', { endsAt: '2030-01-01T09:00:00Z' }],
      ['more than 24 hours', { endsAt: '2030-01-02T10:00:01Z' }],
      [
        'a start in the past',
        { startsAt: '2020-01-01T10:00:00Z', endsAt: '2020-01-01T11:00:00Z' },
      ],
      ['a resource id that is not a UUID', { resourceId: 'court' }],
    ])('answers 400 for %s', async (_name, change) => {
      const response = await book(change);
      expect(response.statusCode).toBe(400);
      const { details } = badRequestSchema.parse(response.json()).error;
      expect(Object.keys(change)).toContain(details.fields[0]!.field);
    });

    it('answers 404 for an unknown resource', async () => {
      const id = randomUUID();
      const response = await book({ resourceId: id });
      expect(response.statusCode).toBe(404);
      expect(notFoundSchema.parse(response.json()).error.details).toEqual({
        type: 'resource',
        id,
      });
    });

    it('answers 422 when a key is used for another request', async () => {
      const key = randomUUID();
      await book({}, key);
      const response = await book({ endsAt: '2030-01-01T10:30:00Z' }, key);
      expect(response.statusCode).toBe(422);
      expect(unprocessableSchema.parse(response.json()).error.details).toEqual({
        idempotencyKey: key,
      });
    });

    it('gives one 201 and nineteen 409s for the same time', async () => {
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => book()),
      );
      const codes = responses
        .map(({ statusCode }) => statusCode)
        .sort((a, b) => a - b);
      expect(codes).toEqual([201, ...Array<number>(19).fill(409)]);
      const refused = responses.find(({ statusCode }) => statusCode === 409)!;
      expect(conflictSchema.parse(refused.json()).error.details).toEqual({
        resourceId,
        startsAt: '2030-01-01T10:00:00.000Z',
        endsAt: '2030-01-01T11:00:00.000Z',
      });
    });

    it('answers 503 with Retry-After while the resource is busy', async () => {
      await prisma.client.transaction(async (holder) => {
        await holder.orm.public.Resource.where({ id: resourceId })
          .forNoKeyUpdate()
          .first();
        const response = await book();
        expect(response.statusCode).toBe(503);
        expect(response.headers['retry-after']).toBe('3');
        expect(unavailableSchema.parse(response.json()).error.details).toEqual({
          retryAfterSeconds: 3,
        });
      });
    });
  });

  describe('a repeated POST /bookings', () => {
    it('shows a hold that has lapsed as EXPIRED', async () => {
      const key = randomUUID();
      const id = (await book({}, key)).json().data.id;
      await save(id, { expiresAt: past });
      const response = await book({}, key);
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({ id, status: 'EXPIRED' });
    });
  });

  describe('GET /bookings/:id', () => {
    it('answers 200 with the booking', async () => {
      const created = (await book()).json();
      const response = await get(`/bookings/${created.data.id}`);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ ...created, statusCode: 200 });
    });

    it('shows a hold that has lapsed as EXPIRED', async () => {
      const id = await hold();
      await save(id, { expiresAt: past });
      const response = await get(`/bookings/${id}`);
      expect(response.json().data).toMatchObject({
        status: 'EXPIRED',
        expiresAt: past.toISOString(),
      });
    });
  });

  describe('GET /bookings/:id/history', () => {
    /** Saves an event as the consumer does. Its minute sets recordedAt. */
    const saveEvent = async (
      bookingId: string,
      eventType: string,
      sequence: bigint,
      minute: string,
    ): Promise<void> => {
      await prisma.client.orm.public.BookingHistory.create({
        eventId: randomUUID(),
        bookingId,
        eventType,
        sequence,
        recordedAt: new Date(`2029-01-01T10:${minute}:00Z`),
      });
    };

    it('lists the events by sequence, whatever their arrival or time', async () => {
      const id = await hold();
      await saveEvent(id, 'booking.cancelled', 10n, '01');
      await saveEvent(id, 'booking.created', 8n, '00');
      await saveEvent(id, 'booking.confirmed', 9n, '02');
      const response = await get(`/bookings/${id}/history`);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        success: true,
        statusCode: 200,
        data: {
          bookingId: id,
          events: [
            {
              type: 'booking.created',
              recordedAt: '2029-01-01T10:00:00.000Z',
            },
            {
              type: 'booking.confirmed',
              recordedAt: '2029-01-01T10:02:00.000Z',
            },
            {
              type: 'booking.cancelled',
              recordedAt: '2029-01-01T10:01:00.000Z',
            },
          ],
        },
      });
    });

    it('answers 200 with an empty list before the first event arrives', async () => {
      const id = await hold();
      const response = await get(`/bookings/${id}/history`);
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual({ bookingId: id, events: [] });
    });

    it('leaves out the events of other bookings', async () => {
      const id = await hold();
      const other = await hold({
        startsAt: '2030-01-01T12:00:00Z',
        endsAt: '2030-01-01T13:00:00Z',
      });
      await saveEvent(other, 'booking.created', 1n, '00');
      const response = await get(`/bookings/${id}/history`);
      expect(response.json().data.events).toEqual([]);
    });
  });

  describe('POST /bookings/:id/payments', () => {
    it('answers 201, then 200 with the same payment', async () => {
      const id = await hold();
      const first = await post(`/bookings/${id}/payments`, {});
      expect(first.statusCode).toBe(201);
      expect(first.json()).toEqual({
        success: true,
        statusCode: 201,
        data: {
          id: expect.any(String),
          bookingId: id,
          amountMinor: 10000,
          currency: 'SAR',
          status: 'PENDING',
          createdAt: expect.any(String),
        },
      });
      const second = await post(`/bookings/${id}/payments`, {});
      expect(second.statusCode).toBe(200);
      expect(second.json().data.id).toBe(first.json().data.id);
    });

    it('answers 503 with Retry-After when the gateway is away', async () => {
      const id = await hold();
      jest
        .spyOn(app.get(MockPaymentGateway, { strict: false }), 'start')
        .mockRejectedValue(new PaymentGatewayUnavailableError());
      const response = await post(`/bookings/${id}/payments`, {});
      expect(response.statusCode).toBe(503);
      expect(response.headers['retry-after']).toBe('3');
      unavailableSchema.parse(response.json());
    });
  });

  describe('POST /bookings/:id/confirm', () => {
    it('answers 200 with the confirmed booking, also when repeated', async () => {
      const id = await holdAndPay();
      // Without a body, because the request needs none.
      const confirm = () =>
        app.inject({
          method: 'POST',
          url: `/bookings/${id}/confirm`,
          headers: signedIn,
        });
      const first = await confirm();
      expect(first.statusCode).toBe(200);
      expect(first.json().data).toMatchObject({
        id,
        status: 'CONFIRMED',
        expiresAt: null,
      });
      expect((await confirm()).json()).toEqual(first.json());
    });

    it('answers 409 when nothing was paid', async () => {
      const id = await hold();
      const response = await post(`/bookings/${id}/confirm`, {});
      expect(response.statusCode).toBe(409);
      expect(conflictSchema.parse(response.json()).error).toMatchObject({
        code: 'PAYMENT_NOT_COMPLETED',
        details: { bookingId: id, paymentStatus: null },
      });
    });

    it('answers 409 for a hold that has expired', async () => {
      const id = await holdAndPay();
      await save(id, { expiresAt: past });
      const response = await post(`/bookings/${id}/confirm`, {});
      expect(response.statusCode).toBe(409);
      expect(conflictSchema.parse(response.json()).error).toMatchObject({
        code: 'HOLD_EXPIRED',
        details: { bookingId: id, expiresAt: past.toISOString() },
      });
    });
  });

  describe('POST /bookings/:id/cancel', () => {
    it('answers 200 with the cancelled booking, also when repeated', async () => {
      const id = await holdAndConfirm();
      const first = await post(`/bookings/${id}/cancel`, {});
      expect(first.statusCode).toBe(200);
      expect(first.json().data).toMatchObject({ id, status: 'CANCELLED' });
      const second = await post(`/bookings/${id}/cancel`, {});
      expect(second.json()).toEqual(first.json());
    });

    it('makes the booking impossible to pay for or confirm', async () => {
      const id = await hold();
      await post(`/bookings/${id}/cancel`, {});
      for (const action of ['payments', 'confirm']) {
        const response = await post(`/bookings/${id}/${action}`, {});
        expect(response.statusCode).toBe(409);
        expect(conflictSchema.parse(response.json()).error).toMatchObject({
          code: 'BOOKING_CANCELLED',
          details: { bookingId: id },
        });
      }
    });

    it('answers 409 once a confirmed booking has started', async () => {
      const id = await holdAndConfirm();
      await save(id, { startsAt: past });
      const response = await post(`/bookings/${id}/cancel`, {});
      expect(response.statusCode).toBe(409);
      expect(conflictSchema.parse(response.json()).error).toMatchObject({
        code: 'BOOKING_STARTED',
        details: { bookingId: id, startsAt: past.toISOString() },
      });
    });
  });

  describe.each([
    ['GET', ''],
    ['GET', '/history'],
    ['POST', '/payments'],
    ['POST', '/confirm'],
    ['POST', '/cancel'],
  ] as const)('%s /bookings/:id%s', (method, path) => {
    it('answers 404 for an unknown booking', async () => {
      const id = randomUUID();
      const response = await app.inject({
        method,
        url: `/bookings/${id}${path}`,
        headers: signedIn,
      });
      expect(response.statusCode).toBe(404);
      expect(notFoundSchema.parse(response.json()).error.details).toEqual({
        type: 'booking',
        id,
      });
    });

    it('answers 400 for an id that is not a UUID', async () => {
      const response = await app.inject({
        method,
        url: `/bookings/42${path}`,
        headers: signedIn,
      });
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [{ field: 'id', message: expect.any(String) }],
      });
    });
  });

  describe('GET /resources/:id/availability', () => {
    const availability = (
      from = '2030-01-01T00:00:00Z',
      to = '2030-01-02T00:00:00Z',
      id = resourceId,
    ) =>
      get(
        `/resources/${id}/availability?${new URLSearchParams({ from, to }).toString()}`,
      );

    const between = (start: string, end: string) => ({
      startsAt: `2030-01-01T${start}:00.000Z`,
      endsAt: `2030-01-01T${end}:00.000Z`,
    });

    it('lists holds and confirmed bookings in order, without ids', async () => {
      await hold(between('14:00', '15:00'));
      await holdAndConfirm(between('10:00', '11:00'));
      const response = await availability();
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        success: true,
        statusCode: 200,
        data: {
          resourceId,
          from: '2030-01-01T00:00:00.000Z',
          to: '2030-01-02T00:00:00.000Z',
          busy: [between('10:00', '11:00'), between('14:00', '15:00')],
        },
      });
    });

    it('leaves out cancelled bookings, lapsed holds and other resources', async () => {
      await post(`/bookings/${await holdAndConfirm()}/cancel`, {});
      await save(await hold(), { expiresAt: past });
      const other = await prisma.client.orm.public.Resource.create(COURT);
      await hold({ resourceId: other.id });
      expect((await availability()).json().data.busy).toEqual([]);
    });

    it('includes only bookings that overlap the window, in full', async () => {
      await hold(between('09:00', '10:00'));
      await hold(between('10:00', '12:00'));
      await hold(between('13:00', '14:00'));
      const response = await availability(
        '2030-01-01T14:00:00+03:00',
        '2030-01-01T13:00:00Z',
      );
      expect(response.json().data.busy).toEqual([between('10:00', '12:00')]);
    });

    it('shows a booking that crosses midnight on both days', async () => {
      await hold({
        startsAt: '2030-01-01T20:00:00Z',
        endsAt: '2030-01-02T04:00:00Z',
      });
      const days = [
        await availability(),
        await availability('2030-01-02T00:00:00Z', '2030-01-03T00:00:00Z'),
      ];
      expect(days.map((day) => day.json().data.busy.length)).toEqual([1, 1]);
    });

    it('answers 404 for an unknown resource', async () => {
      const id = randomUUID();
      const response = await availability(undefined, undefined, id);
      expect(response.statusCode).toBe(404);
      expect(notFoundSchema.parse(response.json()).error.details).toEqual({
        type: 'resource',
        id,
      });
    });

    it('answers 400 for more than 31 days', async () => {
      const response = await availability(undefined, '2030-02-02T00:00:00Z');
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [{ field: 'to', message: expect.any(String) }],
      });
    });

    it('answers 400 for a time without an offset', async () => {
      const response = await availability('2030-01-01T00:00:00');
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [{ field: 'from', message: expect.any(String) }],
      });
    });

    it('answers 400 without a window', async () => {
      const response = await get(`/resources/${resourceId}/availability`);
      expect(response.statusCode).toBe(400);
      expect(
        badRequestSchema
          .parse(response.json())
          .error.details.fields.map(({ field }) => field),
      ).toEqual(['from', 'to']);
    });
  });

  describe('errors outside the modules', () => {
    it('answers 404 for an unknown route, without its query', async () => {
      const response = await post('/unknown?token=secret', {});
      expect(response.statusCode).toBe(404);
      expect(notFoundSchema.parse(response.json()).error.details).toEqual({
        type: 'route',
        id: 'POST /unknown',
      });
    });

    it('answers 400 for a body that is not JSON', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/resources',
        payload: '{bad',
        headers: { 'content-type': 'application/json' },
      });
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [],
      });
    });

    it('answers 413 for a body that is too large', async () => {
      const response = await post('/resources', {
        name: 'a'.repeat(200 * 1024),
      });
      expect(response.statusCode).toBe(413);
      expect(refusedSchema.parse(response.json()).statusCode).toBe(413);
    });

    it('logs an unexpected error and answers 500 without details', async () => {
      const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
      const failure = new Error('password=hunter2');
      jest
        .spyOn(app.get(ResourcesService), 'create')
        .mockRejectedValue(failure);

      const response = await post('/resources', COURT, asAdmin);

      expect(response.statusCode).toBe(500);
      internalErrorSchema.parse(response.json());
      expect(response.body).not.toContain('hunter2');
      expect(log).toHaveBeenCalledWith(failure);
    });
  });
});
