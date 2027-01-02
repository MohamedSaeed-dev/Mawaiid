import { randomUUID } from 'node:crypto';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { notFoundSchema } from '../../src/common/dtos/error-envelope.dto';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { ResourceTransactionService } from '../../src/modules/bookings/services/resource-transaction.service';
import { MockPaymentGateway } from '../../src/modules/payments/services/mock-payment-gateway.service';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';
import { signInAs } from './sign-in';

type Method = 'GET' | 'POST';
type User = Awaited<ReturnType<typeof signInAs>>;

/** Every request under /bookings/:id. */
const REQUESTS: [Method, string][] = [
  ['GET', ''],
  ['GET', '/history'],
  ['POST', '/payments'],
  ['POST', '/confirm'],
  ['POST', '/cancel'],
];

describe('Ownership of bookings', () => {
  let app: NestNodeApplication;
  let prisma: PrismaService;
  let owner: User;
  let stranger: User;
  let resourceId: string;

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
    owner = await signInAs(app, 'CUSTOMER');
    stranger = await signInAs(app, 'CUSTOMER');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    resourceId = (await prisma.client.orm.public.Resource.create(COURT)).id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const send = (user: User, method: Method, url: string) =>
    app.inject({
      method,
      url,
      headers: user.headers,
      ...(method === 'POST' && { payload: {} }),
    });

  const book = (user: User, hour = 10, key: string = randomUUID()) =>
    app.inject({
      method: 'POST',
      url: '/bookings',
      payload: {
        resourceId,
        startsAt: `2030-01-01T${hour}:00:00Z`,
        endsAt: `2030-01-01T${hour + 1}:00:00Z`,
      },
      headers: { ...user.headers, 'idempotency-key': key },
    });

  /** A booking of the owner, after the given requests. */
  const bookingAfter = async (...steps: string[]): Promise<string> => {
    const { id } = (await book(owner)).json().data;
    for (const step of steps) {
      const answer = await send(owner, 'POST', `/bookings/${id}/${step}`);
      expect(answer.statusCode).toBeLessThan(300);
    }
    return id;
  };

  const savedRows = async (id: string) => {
    const { Booking, Payment } = prisma.client.orm.public;
    return {
      booking: await Booking.where({ id }).first(),
      payments: await Payment.where({ bookingId: id }).all(),
    };
  };

  // In each state the owner would get a different answer. None may show.
  const past = new Date('2020-01-01T10:00:00Z');
  const states: [string, () => Promise<string>][] = [
    ['a hold', () => bookingAfter()],
    ['a paid hold', () => bookingAfter('payments')],
    ['a confirmed booking', () => bookingAfter('payments', 'confirm')],
    ['a cancelled booking', () => bookingAfter('payments', 'cancel')],
    [
      'a lapsed hold',
      async () => {
        const id = await bookingAfter('payments');
        await prisma.client.orm.public.Booking.where({ id }).updateAll({
          expiresAt: past,
        });
        return id;
      },
    ],
    [
      'a booking that has started',
      async () => {
        const id = await bookingAfter('payments', 'confirm');
        await prisma.client.orm.public.Booking.where({ id }).updateAll({
          startsAt: past,
        });
        return id;
      },
    ],
  ];

  describe.each(states)('%s of another user', (_name, create) => {
    it('looks exactly like one that does not exist, and stays as it is', async () => {
      const id = await create();
      const before = await savedRows(id);
      const unknown = randomUUID();
      const gateway = app.get(MockPaymentGateway, { strict: false });
      const untouched = [
        jest.spyOn(gateway, 'start'),
        jest.spyOn(gateway, 'read'),
        jest.spyOn(gateway, 'collect'),
        jest.spyOn(gateway, 'giveBack'),
        // Nor does the request make others wait for the resource.
        jest.spyOn(app.get(ResourceTransactionService), 'run'),
      ];

      for (const [method, path] of REQUESTS) {
        const answer = await send(stranger, method, `/bookings/${id}${path}`);
        const missing = await send(
          stranger,
          method,
          `/bookings/${unknown}${path}`,
        );
        expect(answer.statusCode).toBe(404);
        expect(notFoundSchema.parse(answer.json()).error.details).toEqual({
          type: 'booking',
          id,
        });
        expect(answer.body.replaceAll(id, unknown)).toBe(missing.body);
        expect(Object.keys(answer.headers)).toEqual(
          Object.keys(missing.headers),
        );
      }

      for (const spy of untouched) expect(spy).not.toHaveBeenCalled();
      expect(await savedRows(id)).toEqual(before);
    });
  });

  it('lets the owner make every request', async () => {
    const id = await bookingAfter();
    const answers = [];
    for (const [method, path] of REQUESTS) {
      answers.push(await send(owner, method, `/bookings/${id}${path}`));
    }
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([
      200, 200, 201, 200, 200,
    ]);
  });

  it('gives two users with one idempotency key their own bookings', async () => {
    const key = randomUUID();
    const first = await book(owner, 10, key);
    const second = await book(stranger, 12, key);
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(second.json().data.id).not.toBe(first.json().data.id);

    const repeated = await book(owner, 10, key);
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json().data.id).toBe(first.json().data.id);
  });

  it('answers 409 to the same request from another user with the same key', async () => {
    const key = randomUUID();
    const { id } = (await book(owner, 10, key)).json().data;
    const copy = await book(stranger, 10, key);
    expect(copy.statusCode).toBe(409);
    expect(copy.json().error.code).toBe('TIME_TAKEN');
    expect(copy.body).not.toContain(id);
  });

  it('never shows who made a booking', async () => {
    const created = await book(owner);
    const { id } = created.json().data;
    const read = await send(owner, 'GET', `/bookings/${id}`);
    const availability = await send(
      stranger,
      'GET',
      `/resources/${resourceId}/availability?from=2030-01-01T00:00:00Z&to=2030-01-02T00:00:00Z`,
    );
    expect(availability.json().data.busy).toHaveLength(1);
    const events = await prisma.client.orm.public.OutboxEvent.where({
      aggregateId: id,
    }).all();
    expect(events).toHaveLength(1);
    for (const text of [
      created.body,
      read.body,
      availability.body,
      JSON.stringify(events[0]!.payload),
    ]) {
      expect(text).not.toContain(owner.id);
    }
  });
});
