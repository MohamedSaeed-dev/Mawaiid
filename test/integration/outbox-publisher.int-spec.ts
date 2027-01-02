import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { BOOKING_HISTORY_GROUP } from '../../src/modules/bookings/constants/booking.constants';
import { BookingsService } from '../../src/modules/bookings/services/bookings.service';
import { BookingLifecycleService } from '../../src/modules/bookings/services/booking-lifecycle.service';
import { EVENTS_TOPIC } from '../../src/modules/events/constants/events.constants';
import type { EventMessageDto } from '../../src/modules/events/dtos/event-message.dto';
import { EventProducerService } from '../../src/modules/events/services/event-producer.service';
import { RoundOutcome } from '../../src/modules/outbox/enums/round-outcome.enum';
import { OutboxPublisherService } from '../../src/modules/outbox/services/outbox-publisher.service';
import {
  createEmptyDatabase,
  dropDatabase,
  execute,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { createTestKafka, readTopic, testKafkaBrokers } from './kafka';
import { COURT } from './resources';
import { signInAs } from './sign-in';

// A database of its own, because a publisher takes every event it finds.
const databaseName = 'mawaiid_publisher_test';

const notStopped = new AbortController().signal;

describe('Outbox publisher', () => {
  const kafka = createTestKafka();
  const admin = kafka.admin();
  let topic: string;
  let prisma: PrismaService;
  let userId: string;
  let closing: (() => Promise<void>)[];

  /** The last one turns on both the publisher and the consumer. */
  const createSecrets = (brokers = testKafkaBrokers(), useKafka = false) =>
    new Secrets(
      3000,
      testDatabaseUrl(databaseName),
      15,
      'mock',
      brokers,
      useKafka,
      useKafka,
    );

  beforeAll(async () => {
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    await admin.connect();
  });

  afterAll(async () => {
    await admin.disconnect();
    await dropDatabase(databaseName);
  });

  beforeEach(async () => {
    closing = [];
    topic = `test-${randomUUID()}`;
    await execute(
      testDatabaseUrl(databaseName),
      'TRUNCATE public.outbox_events, public.booking_histories, public.payments, public.bookings',
    );
    prisma = createDatabaseClient();
    const user = await prisma.client.orm.public.User.create({
      email: `${randomUUID()}@example.com`,
      passwordHash: '!',
    });
    userId = user.id;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    for (const close of closing.reverse()) await close();
    await admin.deleteGroups([`group-${topic}`]).catch(() => undefined);
    await admin.deleteTopics({ topics: [topic] }).catch(() => undefined);
  });

  const createDatabaseClient = (): PrismaService => {
    const client = new PrismaService(createSecrets());
    closing.push(() => client.onApplicationShutdown());
    return client;
  };

  const createProducer = (): EventProducerService => {
    const producer = new EventProducerService(createSecrets(), topic);
    closing.push(() => producer.onApplicationShutdown());
    return producer;
  };

  /** Connections of its own, like another instance of the application. */
  const createPublisher = (
    producer: Pick<EventProducerService, 'send'> = createProducer(),
  ): OutboxPublisherService =>
    new OutboxPublisherService(
      createDatabaseClient(),
      producer as EventProducerService,
    );

  const startApplication = async (secrets: Secrets) => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(secrets)
      .overrideProvider(EVENTS_TOPIC)
      .useValue(topic)
      .overrideProvider(BOOKING_HISTORY_GROUP)
      .useValue(`group-${topic}`)
      .compile();
    const app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    closing.push(() => app.close());
    await app.init();
    return app;
  };

  const createResource = async (): Promise<string> =>
    (await prisma.client.orm.public.Resource.create(COURT)).id;

  const bookingAt = (resourceId: string, hour: number) => ({
    userId,
    resourceId,
    idempotencyKey: randomUUID(),
    startsAt: new Date(Date.UTC(2030, 0, 1, hour)),
    endsAt: new Date(Date.UTC(2030, 0, 1, hour + 1)),
  });

  const record = (
    resourceId: string,
    payload: Record<string, string | null> = {},
    orm = prisma.client.orm,
  ) =>
    orm.public.OutboxEvent.create({
      resourceId,
      aggregateType: 'booking',
      aggregateId: randomUUID(),
      eventType: 'booking.created',
      payload,
    });

  const savedEvents = () =>
    prisma.client.orm.public.OutboxEvent.orderBy((event) =>
      event.sequence.asc(),
    ).all();

  const waitingCount = async () =>
    (await savedEvents()).filter(({ published }) => !published).length;

  const arrivals = async () =>
    (await readTopic(kafka, admin, topic)).map(
      ({ value }) => value as EventMessageDto,
    );

  it('sends the events of simultaneous bookings in order, with several publishers', async () => {
    const app = await startApplication(createSecrets());
    const bookings = app.get(BookingsService);
    const lifecycle = app.get(BookingLifecycleService);
    const resources = await Promise.all(
      Array.from({ length: 8 }, createResource),
    );
    let booked = false;
    const publishers = Array.from({ length: 4 }, () => createPublisher());

    const publishing = publishers.map(async (publisher) => {
      while (!booked || (await waitingCount()) > 0) {
        await publisher.publishRound(notStopped);
      }
    });
    await Promise.all(
      resources.map(async (resourceId) => {
        await Promise.all(
          Array.from({ length: 8 }, async (_, hour) => {
            const { booking } = await bookings.create(
              bookingAt(resourceId, hour),
            );
            if (hour % 2 === 0) await lifecycle.cancel(booking.id, userId);
          }),
        );
      }),
    );
    booked = true;
    await Promise.all(publishing);

    const saved = await savedEvents();
    const arrived = await arrivals();
    expect(saved).toHaveLength(8 * 12);
    // Nothing is lost, and nothing is sent twice while nothing fails.
    expect(arrived).toHaveLength(saved.length);
    for (const id of resources) {
      const idsOf = (events: { resourceId: string }[], key: string) =>
        events
          .filter(({ resourceId }) => resourceId === id)
          .map((event) => (event as unknown as Record<string, string>)[key]);
      expect(idsOf(arrived, 'eventId')).toEqual(idsOf(saved, 'id'));
    }
  });

  it('sends an event again when the connection is lost before it is marked', async () => {
    const resourceId = await createResource();
    const first = await record(resourceId);
    const second = await record(resourceId);
    const producer = createProducer();
    const interrupted = createPublisher({
      send: async (event) => {
        await producer.send(event);
        if (event.eventId !== second.id) return;
        // What PostgreSQL does to a publisher that stopped responding.
        await execute(
          testDatabaseUrl(databaseName),
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
           WHERE datname = '${databaseName}' AND state = 'idle in transaction'`,
        );
      },
    });

    await expect(interrupted.publishRound(notStopped)).rejects.toThrow();
    expect(await waitingCount()).toBe(2);
    await createPublisher(producer).publishRound(notStopped);

    expect(await waitingCount()).toBe(0);
    expect((await arrivals()).map(({ eventId }) => eventId)).toEqual([
      first.id,
      second.id,
      first.id,
      second.id,
    ]);
  });

  it('keeps taking bookings while Kafka is down, and sends their events later', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const gate = createServer().listen(0, '127.0.0.1');
    await once(gate, 'listening');
    const { port } = gate.address() as AddressInfo;
    gate.close();
    await once(gate, 'close');
    const app = await startApplication(
      createSecrets([`127.0.0.1:${port}`], true),
    );
    const resourceId = await createResource();

    for (const hour of [1, 2, 3]) {
      await app.get(BookingsService).create(bookingAt(resourceId, hour));
    }
    while (jest.mocked(Logger.prototype.warn).mock.calls.length === 0) {
      await wait(50);
    }
    expect(await waitingCount()).toBe(3);

    // Kafka is back: its address now leads to the real one.
    const proxy = await openProxy(port);
    closing.unshift(async () => void proxy.close());
    while ((await waitingCount()) > 0) await wait(100);

    const ids = (await savedEvents()).map(({ id }) => id);
    expect((await arrivals()).map(({ eventId }) => eventId)).toEqual(ids);
  });

  it('fills the history of a booking that was made and cancelled', async () => {
    const app = await startApplication(createSecrets(undefined, true));
    const resourceId = await createResource();
    const { headers } = await signInAs(app, 'CUSTOMER');
    const created = await app.inject({
      method: 'POST',
      url: '/bookings',
      payload: {
        resourceId,
        startsAt: '2030-01-01T10:00:00Z',
        endsAt: '2030-01-01T11:00:00Z',
      },
      headers: { ...headers, 'idempotency-key': randomUUID() },
    });
    const url = `/bookings/${created.json().data.id}`;
    await app.inject({ method: 'POST', url: `${url}/cancel`, headers });

    const readEvents = async (): Promise<unknown[]> =>
      (
        await app.inject({ method: 'GET', url: `${url}/history`, headers })
      ).json().data.events;
    while ((await readEvents()).length < 2) await wait(100);

    expect(await readEvents()).toEqual([
      { type: 'booking.created', recordedAt: expect.any(String) },
      { type: 'booking.cancelled', recordedAt: expect.any(String) },
    ]);
  });

  const openProxy = async (port: number): Promise<Server> => {
    const [host, kafkaPort] = testKafkaBrokers()[0]!.split(':');
    const proxy = createServer((socket) => {
      const target = connect(Number(kafkaPort), host);
      socket.pipe(target).pipe(socket);
      socket.on('error', () => target.destroy());
      target.on('error', () => socket.destroy());
    }).listen(port, '127.0.0.1');
    await once(proxy, 'listening');
    return proxy;
  };

  it('holds back the events after a refused one, and no other resource', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const [blocked, other] = [await createResource(), await createResource()];
    const before = await record(blocked);
    const refused = await record(blocked, { text: 'x'.repeat(2 ** 21) });
    const after = await record(blocked);
    const elsewhere = await record(other);
    const publisher = createPublisher();

    await publisher.publishRound(notStopped);
    // The refused event waits for its next attempt, so this changes nothing.
    await publisher.publishRound(notStopped);

    const sent = (await arrivals()).map(({ eventId }) => eventId);
    expect(sent.toSorted()).toEqual([before.id, elsewhere.id].toSorted());
    const saved = await savedEvents();
    expect(saved.find(({ id }) => id === after.id)).toMatchObject({
      published: false,
      attempts: 0,
    });
    const waiting = saved.find(({ id }) => id === refused.id)!;
    expect(waiting).toMatchObject({ published: false, attempts: 1 });
    const delay = waiting.nextAttemptAt!.getTime() - Date.now();
    expect(delay).toBeGreaterThan(0);

    // Once the cause is fixed and the time has come, both follow in order.
    await prisma.client.orm.public.OutboxEvent.where({
      id: refused.id,
    }).updateAll({ payload: {}, nextAttemptAt: new Date(0) });
    await publisher.publishRound(notStopped);
    const blockedEvents = (await arrivals()).filter(
      ({ resourceId }) => resourceId === blocked,
    );
    expect(blockedEvents.map(({ eventId }) => eventId)).toEqual([
      before.id,
      refused.id,
      after.id,
    ]);
  });

  it('sends an event whose number is lower than one already sent', async () => {
    const publisher = createPublisher();
    const [slow, fast] = [await createResource(), await createResource()];

    const [late, early] = await prisma.client.transaction(async (tx) => {
      const lower = await record(slow, {}, tx.orm);
      const higher = await record(fast);
      await publisher.publishRound(notStopped);
      return [lower, higher];
    });
    expect(late!.sequence < early!.sequence).toBe(true);
    await publisher.publishRound(notStopped);

    expect(await waitingCount()).toBe(0);
    const sent = (await arrivals()).map(({ eventId }) => eventId);
    expect(sent.toSorted()).toEqual([early!.id, late!.id].toSorted());
  });

  it('blocks neither bookings nor other resources while it sends', async () => {
    const app = await startApplication(createSecrets());
    const resourceId = await createResource();
    await record(resourceId);
    let started!: () => void;
    const sending = new Promise<void>((resolve) => (started = resolve));
    let confirm!: () => void;
    const slowRound = createPublisher({
      send: () => {
        started();
        return new Promise((resolve) => (confirm = resolve));
      },
    }).publishRound(notStopped);
    await sending;

    await app.get(BookingsService).create(bookingAt(resourceId, 1));
    const elsewhere = await record(await createResource());
    const sent: string[] = [];
    await createPublisher({
      send: async ({ eventId }) => void sent.push(eventId),
    }).publishRound(notStopped);

    // The events of the first resource stay with the publisher that has it.
    expect(sent).toEqual([elsewhere.id]);
    confirm();
    await slowRound;
  });

  const recordBacklog = (resources: number) =>
    execute(
      testDatabaseUrl(databaseName),
      `INSERT INTO public.outbox_events
         (resource_id, aggregate_type, aggregate_id, event_type, payload)
       SELECT ('00000000-0000-4000-8000-' || lpad((i % ${resources})::text, 12, '0'))::uuid,
         'booking', uuidv7(), 'booking.created', '{}'
       FROM generate_series(1, 50000) AS i`,
    );

  // A long backlog makes each claim slow enough for another publisher to finish
  // its round between the moment when the claim reads a row and locks it.
  it('never lets two publishers share a resource', async () => {
    await recordBacklog(40);
    const sent = new Map<string, number[]>();
    const publishers = Array.from({ length: 4 }, () =>
      createPublisher({
        send: async ({ resourceId, sequence }) => {
          const sequences = sent.get(resourceId) ?? [];
          sent.set(resourceId, [...sequences, Number(sequence)]);
          await wait(1);
        },
      }),
    );

    await Promise.all(
      publishers.map(async (publisher) => {
        for (let round = 0; round < 15; round++) {
          await publisher.publishRound(notStopped);
        }
      }),
    );

    expect(sent.size).toBe(40);
    for (const sequences of sent.values()) {
      const inOrder = [...new Set(sequences)].toSorted((a, b) => a - b);
      expect(sequences).toEqual(inOrder);
    }
  });

  it('stays fast with 50,000 waiting events of few resources', async () => {
    await recordBacklog(20);
    let count = 0;
    const publisher = createPublisher({
      send: async () => {
        count++;
      },
    });
    await publisher.publishRound(notStopped);

    const startedAt = Date.now();
    await expect(publisher.publishRound(notStopped)).resolves.toBe(
      RoundOutcome.Full,
    );

    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(count).toBe(200);
  });
});
