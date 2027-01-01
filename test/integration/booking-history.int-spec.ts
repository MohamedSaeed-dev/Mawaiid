import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { BOOKING_HISTORY_GROUP } from '../../src/modules/bookings/constants/booking.constants';
import { BookingHistoryService } from '../../src/modules/bookings/services/booking-history.service';
import { EVENTS_TOPIC } from '../../src/modules/events/constants/events.constants';
import type { EventMessageDto } from '../../src/modules/events/dtos/event-message.dto';
import { EventConsumerService } from '../../src/modules/events/services/event-consumer.service';
import { EventProducerService } from '../../src/modules/events/services/event-producer.service';
import type { EventHandler } from '../../src/modules/events/types/event-handler.type';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';

const secretsWith = (brokers: string[], consumer: boolean) =>
  new Secrets(3000, testDatabaseUrl(), 15, 'mock', brokers, consumer);

/** Starts the whole application, which reads the given topic as the group. */
async function startApplication(
  topic: string,
  groupId: string,
  brokers = testKafkaBrokers(),
): Promise<NestNodeApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(Secrets)
    .useValue(secretsWith(brokers, true))
    .overrideProvider(EVENTS_TOPIC)
    .useValue(topic)
    .overrideProvider(BOOKING_HISTORY_GROUP)
    .useValue(groupId)
    .compile();
  const app = moduleRef.createNestApplication<NestNodeApplication>(
    new NodeAdapter(),
  );
  await app.init();
  return app;
}

async function waitUntil(isTrue: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!(await isTrue())) {
    if (Date.now() > deadline) throw new Error('It never became true');
    await wait(50);
  }
}

describe('Booking history', () => {
  // Every test has its own topic and group, never those of the application.
  let topic: string;
  let groupId: string;
  let bookingId: string;
  let resourceId: string;
  let prisma: PrismaService;
  let history: BookingHistoryService;
  let events: EventProducerService;
  let logError: jest.SpyInstance;
  /** Everything that a test started, in the order to stop it. */
  let stops: (() => Promise<void>)[];

  const kafka = new KafkaJS.Kafka({
    kafkaJS: {
      brokers: testKafkaBrokers(),
      logLevel: KafkaJS.logLevel.NOTHING,
    },
  });
  const admin = kafka.admin();

  beforeAll(async () => {
    await admin.connect();
    prisma = new PrismaService(secretsWith([], false));
    history = new BookingHistoryService(prisma);
  });

  afterAll(async () => {
    await prisma.client.close();
    await admin.disconnect();
  });

  beforeEach(() => {
    topic = `test-${randomUUID()}`;
    groupId = `group-${randomUUID()}`;
    bookingId = randomUUID();
    resourceId = randomUUID();
    events = new EventProducerService(
      secretsWith(testKafkaBrokers(), false),
      topic,
    );
    stops = [];
    logError = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
  });

  afterEach(async () => {
    for (const stop of stops) await stop();
    await events.onApplicationShutdown();
    await admin.deleteGroups([groupId]);
    await admin.deleteTopics({ topics: [topic] });
    jest.restoreAllMocks();
  });

  const createEvent = (sequence: number, eventType: string) =>
    ({
      eventId: randomUUID(),
      eventType,
      sequence: String(sequence),
      resourceId,
      recordedAt: '2027-01-01T10:00:00.000Z',
      payload: { bookingId, resourceId, status: 'PENDING', expiresAt: null },
    }) satisfies EventMessageDto;

  const readHistory = () =>
    prisma.client.orm.public.BookingHistory.where({ bookingId })
      .orderBy((row) => row.sequence.asc())
      .all();

  const historyTypes = async () =>
    (await readHistory()).map(({ eventType }) => eventType);

  /** Starts one consumer of the group, as another instance would. */
  const consume = (handle: EventHandler) => {
    const consumer = new EventConsumerService(
      secretsWith(testKafkaBrokers(), false),
      topic,
    );
    const stop = () => consumer.beforeApplicationShutdown();
    stops.push(stop);
    consumer.consume(groupId, handle);
    return stop;
  };

  it('has one row for each event, whatever is repeated and whenever it arrives', async () => {
    const created = createEvent(9, 'booking.created');
    const confirmed = createEvent(10, 'booking.confirmed');
    const cancelled = createEvent(11, 'booking.cancelled');
    const app = await startApplication(topic, groupId);
    stops.push(() => app.close());

    for (const event of [created, created, cancelled, confirmed, created]) {
      await events.send(event);
    }
    // The last message of the same partition, so the others were handled.
    await events.send(createEvent(12, 'booking.last'));

    await waitUntil(async () =>
      (await historyTypes()).includes('booking.last'),
    );
    expect(await readHistory()).toMatchObject([
      {
        eventId: created.eventId,
        bookingId,
        eventType: 'booking.created',
        sequence: 9n,
        recordedAt: new Date(created.recordedAt),
      },
      { eventId: confirmed.eventId, sequence: 10n },
      { eventId: cancelled.eventId, sequence: 11n },
      { eventType: 'booking.last', sequence: 12n },
    ]);
    expect(logError).not.toHaveBeenCalled();
  });

  it('loses and repeats nothing when a consumer stops before its position is saved', async () => {
    const first = createEvent(1, 'booking.created');
    const second = createEvent(2, 'booking.confirmed');
    await events.send(first);
    await events.send(second);

    // It saves the second row, but fails before Kafka hears about it.
    let failed = false;
    const stop = consume(async (event) => {
      await history.record(event);
      if (event.eventId !== second.eventId) return;
      failed = true;
      throw new Error('crash');
    });
    await waitUntil(() => Promise.resolve(failed));
    await stop();

    const received: string[] = [];
    consume(async (event) => {
      await history.record(event);
      received.push(event.eventId);
    });
    await waitUntil(() => Promise.resolve(received.length > 0));

    expect(received).toEqual([second.eventId]);
    expect(await historyTypes()).toEqual([
      'booking.created',
      'booking.confirmed',
    ]);
  });

  it('tries an event again before it moves on to the next one', async () => {
    const first = createEvent(1, 'booking.created');
    const second = createEvent(2, 'booking.confirmed');
    await events.send(first);
    await events.send(second);

    const attempts: string[] = [];
    consume(async (event) => {
      attempts.push(event.eventId);
      if (attempts.length <= 2) throw new Error('database down');
      await history.record(event);
    });

    await waitUntil(async () => (await readHistory()).length === 2);
    expect(attempts).toEqual([
      first.eventId,
      first.eventId,
      first.eventId,
      second.eventId,
    ]);
  });

  it('skips messages that can never be saved', async () => {
    const good = createEvent(1, 'booking.created');
    const unreadable = [
      'not JSON',
      JSON.stringify({ ...good, sequence: 'first' }),
      JSON.stringify({ ...good, payload: {} }),
      // These have the right format, but PostgreSQL refuses them.
      JSON.stringify({ ...good, sequence: '9'.repeat(30) }),
      JSON.stringify({ ...good, eventType: 'booking\u0000created' }),
    ];
    await admin.createTopics({ topics: [{ topic, numPartitions: 1 }] });
    const producer = kafka.producer();
    await producer.connect();
    await producer.send({
      topic,
      messages: [...unreadable, JSON.stringify(good)].map((value) => ({
        value,
      })),
    });
    await producer.disconnect();

    consume((event) => history.record(event));

    await waitUntil(async () => (await readHistory()).length === 1);
    expect(await readHistory()).toMatchObject([{ eventId: good.eventId }]);
    expect(logError).toHaveBeenCalledTimes(unreadable.length);
  });

  it('saves every event when two instances share the work', async () => {
    const sent = Array.from({ length: 30 }, (_, index) => ({
      ...createEvent(index, 'booking.created'),
      resourceId: randomUUID(),
    }));
    const handled = [0, 0];
    for (const index of [0, 1]) {
      consume(async (event) => {
        await history.record(event);
        handled[index]!++;
      });
    }
    // Both have partitions to read, so neither can do all the work alone.
    await waitUntil(async () => {
      const { groups } = await admin.describeGroups([groupId]);
      const members = groups[0]!.members.filter(
        ({ assignment }) => assignment?.topicPartitions.length,
      );
      return members.length === 2;
    });

    for (const event of sent) await events.send(event);

    await waitUntil(async () => (await readHistory()).length === 30);
    expect((await readHistory()).map(({ eventId }) => eventId)).toEqual(
      sent.map(({ eventId }) => eventId),
    );
    expect(Math.min(...handled)).toBeGreaterThan(0);
  });

  it('stops at once while it waits to try again', async () => {
    await events.send(createEvent(1, 'booking.created'));
    let failures = 0;
    const stop = consume(() => {
      failures++;
      return Promise.reject(new Error('database down'));
    });
    // The third wait is 4 seconds.
    await waitUntil(() => Promise.resolve(failures === 3));
    const startedAt = Date.now();
    await stop();
    expect(Date.now() - startedAt).toBeLessThan(3_000);
  });
});

describe('Booking history without Kafka', () => {
  it('lets the application start and stop', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    // Nothing listens on port 1.
    const app = await startApplication('unused', 'unused', ['127.0.0.1:1']);
    try {
      await waitUntil(() => Promise.resolve(warn.mock.calls.length > 0));
      const response = await app.inject({ method: 'GET', url: '/unknown' });
      expect(response.statusCode).toBe(404);
    } finally {
      await app.close();
      warn.mockRestore();
    }
  });
});
