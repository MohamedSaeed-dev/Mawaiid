import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Secrets } from '../../src/core/secrets/secrets';
import {
  eventMessageSchema,
  type EventMessageDto,
} from '../../src/modules/events/dtos/event-message.dto';
import {
  EventRefusedError,
  KafkaUnavailableError,
} from '../../src/modules/events/errors/events.errors';
import { EventProducerService } from '../../src/modules/events/services/event-producer.service';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';

const createProducer = (topic: string, brokers = testKafkaBrokers()) =>
  new EventProducerService(
    new Secrets(3000, testDatabaseUrl(), 15, 'mock', brokers),
    topic,
  );

const createEvent = (
  sequence: number,
  resourceId: string,
  payload: EventMessageDto['payload'] = { status: 'PENDING', expiresAt: null },
): EventMessageDto => ({
  eventId: randomUUID(),
  eventType: 'booking.created',
  sequence: String(sequence),
  resourceId,
  recordedAt: new Date().toISOString(),
  payload,
});

describe('EventProducerService', () => {
  // Every test has its own topic, never the one of the application.
  let topic: string;
  let events: EventProducerService;
  const kafka = new KafkaJS.Kafka({
    kafkaJS: {
      brokers: testKafkaBrokers(),
      logLevel: KafkaJS.logLevel.NOTHING,
    },
  });
  const admin = kafka.admin();

  beforeAll(async () => {
    await admin.connect();
  });

  afterAll(async () => {
    await admin.disconnect();
  });

  beforeEach(() => {
    topic = `test-${randomUUID()}`;
    events = createProducer(topic);
  });

  afterEach(async () => {
    await events.onApplicationShutdown();
    await admin.deleteTopics({ topics: [topic] });
  });

  /** Reads the topic from its start until it has this many messages. */
  const read = async (count: number) => {
    const groupId = `group-${randomUUID()}`;
    const consumer = kafka.consumer({
      kafkaJS: { groupId, fromBeginning: true },
    });
    const messages: { key?: string; partition: number; value: unknown }[] = [];
    await consumer.connect();
    try {
      await consumer.subscribe({ topic });
      await new Promise<void>((resolve, reject) => {
        consumer
          .run({
            eachMessage: async ({ partition, message }) => {
              messages.push({
                key: message.key?.toString(),
                partition,
                value: JSON.parse(message.value!.toString()),
              });
              if (messages.length === count) resolve();
            },
          })
          .catch(reject);
      });
    } finally {
      await consumer.disconnect();
      await admin.deleteGroups([groupId]);
    }
    return messages;
  };

  const partitionCount = async () =>
    (await admin.fetchTopicMetadata({ topics: [topic] }))[0]!.partitions.length;

  it('creates the topic, and delivers the events of each resource in order', async () => {
    const resources = Array.from({ length: 5 }, () => randomUUID());
    const sent = resources.map((resourceId) =>
      Array.from({ length: 10 }, (_, index) => createEvent(index, resourceId)),
    );

    await Promise.all(
      sent.map(async (group) => {
        for (const event of group) await events.send(event);
      }),
    );

    expect(await partitionCount()).toBe(6);
    const messages = await read(50);
    for (const [index, resourceId] of resources.entries()) {
      const received = messages.filter(({ key }) => key === resourceId);
      expect(received.map(({ value }) => value)).toEqual(sent[index]);
      expect(new Set(received.map(({ partition }) => partition)).size).toBe(1);
    }
    for (const { value } of messages) {
      expect(eventMessageSchema.safeParse(value).success).toBe(true);
    }
  });

  it('uses a topic that already exists', async () => {
    await admin.createTopics({ topics: [{ topic, numPartitions: 2 }] });
    await events.send(createEvent(1, randomUUID()));
    expect(await partitionCount()).toBe(2);
  });

  it('reports a refused event, and still sends the next one', async () => {
    const resourceId = randomUUID();
    const tooLarge = createEvent(1, resourceId, { text: 'x'.repeat(2 ** 21) });
    const next = createEvent(2, resourceId);

    await expect(events.send(tooLarge)).rejects.toThrow(EventRefusedError);
    await events.send(next);

    expect(await read(1)).toMatchObject([{ value: next }]);
  });
});

describe('EventProducerService without Kafka', () => {
  /** A port that nothing listens on. */
  const closedPort = async (): Promise<number> => {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    return port;
  };

  it('fails within the time limit instead of hanging', async () => {
    const events = createProducer('unused', [
      `127.0.0.1:${await closedPort()}`,
    ]);
    const startedAt = Date.now();

    await expect(events.send(createEvent(1, randomUUID()))).rejects.toThrow(
      KafkaUnavailableError,
    );

    expect(Date.now() - startedAt).toBeLessThan(10_000);
    await events.onApplicationShutdown();
  });
});
