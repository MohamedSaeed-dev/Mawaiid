import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { Secrets } from '../../src/core/secrets/secrets';
import { BOOKING_HISTORY_GROUP } from '../../src/modules/bookings/constants/booking.constants';
import { EVENTS_TOPIC } from '../../src/modules/events/constants/events.constants';
import { PaymentGatewayUnavailableError } from '../../src/modules/payments/errors/payment.errors';
import { MockPaymentGateway } from '../../src/modules/payments/services/mock-payment-gateway.service';
import { PAYMENT_RECONCILIATION_JOB } from '../../src/modules/scheduled-jobs/constants/scheduled-jobs.constants';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { createTestKafka, testKafkaBrokers } from './kafka';
import { COURT } from './resources';
import { signInAs } from './sign-in';

// A database of its own, because the jobs handle every row they find.
const databaseName = 'mawaiid_whole_path_test';

/**
 * Two instances of the whole application, with every job, the publisher and
 * the consumer turned on. The client only sends HTTP requests, and the jobs do
 * the rest.
 */
describe('The path from a request to its money and history', () => {
  const topic = `test-${randomUUID()}`;
  const groupId = `group-${topic}`;
  const admin = createTestKafka().admin();
  const apps: NestNodeApplication[] = [];
  let db: Client;
  let signedIn: { authorization: string };
  let asAdmin: { authorization: string };

  const startApplication = async (): Promise<void> => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(
          3000,
          testDatabaseUrl(databaseName),
          15,
          'mock',
          testKafkaBrokers(),
          true,
          true,
          true,
          true,
        ),
      )
      .overrideProvider(EVENTS_TOPIC)
      .useValue(topic)
      .overrideProvider(BOOKING_HISTORY_GROUP)
      .useValue(groupId)
      .compile();
    const app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    apps.push(app);
    await app.init();
  };

  beforeAll(async () => {
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    db = new Client({ connectionString: testDatabaseUrl(databaseName) });
    await db.connect();
    await admin.connect();
    await startApplication();
    await startApplication();
    signedIn = (await signInAs(apps[0]!, 'CUSTOMER')).headers;
    asAdmin = (await signInAs(apps[0]!, 'ADMIN')).headers;
  }, 60_000);

  afterAll(async () => {
    await Promise.all(apps.map((app) => app.close()));
    await admin.deleteGroups([groupId]).catch(() => undefined);
    await admin.deleteTopics({ topics: [topic] }).catch(() => undefined);
    await admin.disconnect();
    await db?.end();
    await dropDatabase(databaseName);
  });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const post = async (
    url: string,
    payload: object = {},
    headers: Record<string, string> = {},
  ) => {
    const answer = await apps[0]!.inject({
      method: 'POST',
      url,
      payload,
      headers: { ...signedIn, ...headers },
    });
    return { status: answer.statusCode, data: answer.json().data };
  };

  const get = async (url: string) =>
    (await apps[0]!.inject({ method: 'GET', url, headers: signedIn })).json()
      .data;

  const createResource = async (): Promise<string> =>
    (await post('/resources', COURT, asAdmin)).data.id;

  const book = (resourceId: string, day = 1) =>
    post(
      '/bookings',
      {
        resourceId,
        startsAt: `2030-01-0${day}T10:00:00Z`,
        endsAt: `2030-01-0${day}T11:00:00Z`,
      },
      { 'idempotency-key': randomUUID() },
    );

  const bookAndPay = async (resourceId: string): Promise<string> => {
    const { id } = (await book(resourceId)).data;
    expect((await post(`/bookings/${id}/payments`)).status).toBe(201);
    return id;
  };

  /** The booking and its money, as this application and the gateway see it. */
  const stateOf = async (bookingId: string) => {
    const { rows } = await db.query(
      `SELECT b.status AS booking, p.status AS payment, m.status AS gateway
       FROM bookings b
       JOIN payments p ON p.booking_id = b.id
       JOIN mock_payments m ON m.id = p.gateway_payment_id
       WHERE b.id = $1`,
      [bookingId],
    );
    return rows[0];
  };

  const historyOf = async (bookingId: string): Promise<string[]> =>
    (await get(`/bookings/${bookingId}/history`)).events.map(
      ({ type }: { type: string }) => type,
    );

  /**
   * Lets the minutes pass: makes every planned check due, and runs the jobs of
   * both instances at the same time. A change of a booking plans its next
   * check again, so this happens in every round.
   */
  const runJobs = async (): Promise<void> => {
    await db.query(
      `UPDATE payments SET next_check_at = now() - interval '1 second'
       WHERE next_check_at > now()`,
    );
    await Promise.all(
      apps.flatMap((app) =>
        [...app.get(SchedulerRegistry).getCronJobs().values()].map((job) =>
          job.fireOnTick(),
        ),
      ),
    );
  };

  /** Runs the jobs until the booking, its money and its history are as expected. */
  const expectAfterJobs = async (
    bookingId: string,
    state: { booking: string; payment: string; gateway: string },
    history: string[],
  ): Promise<void> => {
    const read = async () => ({
      ...(await stateOf(bookingId)),
      history: await historyOf(bookingId),
    });
    const expected = { ...state, history };
    const deadline = Date.now() + 20_000;
    let found = await read();
    while (
      JSON.stringify(found) !== JSON.stringify(expected) &&
      Date.now() < deadline
    ) {
      await runJobs();
      await wait(100);
      found = await read();
    }
    expect(found).toEqual(expected);

    // Later rounds have nothing left to change.
    await runJobs();
    expect(await read()).toEqual(expected);
  };

  it('confirms the booking of a client that pays and then disappears', async () => {
    const id = await bookAndPay(await createResource());
    expect(await stateOf(id)).toEqual({
      booking: 'PENDING',
      payment: 'PENDING',
      gateway: 'RESERVED',
    });

    await expectAfterJobs(
      id,
      { booking: 'CONFIRMED', payment: 'COLLECTED', gateway: 'COLLECTED' },
      ['booking.created', 'booking.confirmed'],
    );
  });

  it('returns the money of a hold that expired, and frees its time', async () => {
    const resourceId = await createResource();
    const id = await bookAndPay(resourceId);
    await db.query(
      `UPDATE bookings SET expires_at = now() - interval '1 second'
       WHERE id = $1`,
      [id],
    );

    await expectAfterJobs(
      id,
      { booking: 'EXPIRED', payment: 'RELEASED', gateway: 'RELEASED' },
      ['booking.created', 'booking.expired'],
    );
    expect((await book(resourceId)).status).toBe(201);
  });

  it('keeps serving clients while the gateway is slow to answer the job', async () => {
    const resourceId = await createResource();
    const id = await bookAndPay(resourceId);
    const gateway = apps[1]!.get(MockPaymentGateway);
    const read = gateway.read.bind(gateway);
    const answer = new AbortController();
    let gaveUp = false;
    let asked!: () => void;
    const waiting = new Promise<void>((resolve) => (asked = resolve));
    jest.spyOn(gateway, 'read').mockImplementationOnce(async (paymentId) => {
      asked();
      // The limit keeps a fault from blocking the test forever.
      gaveUp = await wait(5_000, true, { signal: answer.signal }).catch(
        () => false,
      );
      return read(paymentId);
    });

    // Only this one, so that the job cannot wait for another test's payment.
    await db.query(
      `UPDATE payments SET next_check_at = now() - interval '1 second'
       WHERE booking_id = $1`,
      [id],
    );
    const run = apps[1]!
      .get(SchedulerRegistry)
      .getCronJob(PAYMENT_RECONCILIATION_JOB.name)
      .fireOnTick();
    await waiting;
    try {
      // Both would wait if the job kept the resource or the payment locked.
      expect((await book(resourceId, 2)).status).toBe(201);
      expect((await post(`/bookings/${id}/confirm`)).status).toBe(200);
      expect(gaveUp).toBe(false);
    } finally {
      answer.abort();
    }
    await run;

    await expectAfterJobs(
      id,
      { booking: 'CONFIRMED', payment: 'COLLECTED', gateway: 'COLLECTED' },
      ['booking.created', 'booking.confirmed'],
    );
  });

  it('finishes a refund that failed while the client cancelled', async () => {
    jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    const id = await bookAndPay(await createResource());
    expect((await post(`/bookings/${id}/confirm`)).status).toBe(200);
    jest
      .spyOn(apps[0]!.get(MockPaymentGateway), 'giveBack')
      .mockRejectedValueOnce(new PaymentGatewayUnavailableError());

    expect((await post(`/bookings/${id}/cancel`)).status).toBe(200);
    expect(await stateOf(id)).toEqual({
      booking: 'CANCELLED',
      payment: 'COLLECTED',
      gateway: 'COLLECTED',
    });

    await expectAfterJobs(
      id,
      { booking: 'CANCELLED', payment: 'REFUNDED', gateway: 'REFUNDED' },
      ['booking.created', 'booking.confirmed', 'booking.cancelled'],
    );
  });
});
