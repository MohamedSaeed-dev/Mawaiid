import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { KafkaJS } from '@confluentinc/kafka-javascript';

const { Kafka, logLevel } = KafkaJS;

const connectTo = (
  brokers: string[],
  options: Partial<KafkaJS.KafkaConfig> = {},
) =>
  new Kafka({
    kafkaJS: {
      clientId: 'mawaiid-integration-test',
      brokers,
      logLevel: logLevel.NOTHING,
      ...options,
    },
  });

// Proves that the Kafka client works with the broker in docker-compose.yml.
describe('Kafka broker', () => {
  const kafka = connectTo((process.env['KAFKA_BROKERS'] ?? '').split(','));
  const topic = `test-${randomUUID()}`;
  const groupId = `group-${topic}`;
  const admin = kafka.admin();
  const producer = kafka.producer();
  const consumer = kafka.consumer({
    kafkaJS: { groupId, fromBeginning: true },
  });

  beforeAll(async () => {
    await Promise.all([
      admin.connect(),
      producer.connect(),
      consumer.connect(),
    ]);
    await admin.createTopics({ topics: [{ topic, numPartitions: 3 }] });
  });

  afterAll(async () => {
    await consumer.disconnect();
    await admin.deleteGroups([groupId]);
    await admin.deleteTopics({ topics: [topic] });
    await Promise.all([producer.disconnect(), admin.disconnect()]);
  });

  it('delivers the messages of one key to a consumer in order', async () => {
    const values = Array.from({ length: 20 }, (_, index) => String(index));
    for (const value of values) {
      await producer.send({ topic, messages: [{ key: 'k', value }] });
    }

    await consumer.subscribe({ topic });
    const received: string[] = [];
    const partitions = new Set<number>();
    await new Promise<void>((resolve, reject) => {
      consumer
        .run({
          eachMessage: async ({ partition, message }) => {
            partitions.add(partition);
            received.push(
              `${message.key?.toString()}=${message.value?.toString()}`,
            );
            if (received.length === values.length) resolve();
          },
        })
        .catch(reject);
    });

    expect(received).toEqual(values.map((value) => `k=${value}`));
    expect(partitions.size).toBe(1);
  });
});

describe('Kafka that cannot be reached', () => {
  /** A port that nothing listens on. */
  const closedPort = async (): Promise<number> => {
    const server = createServer();
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return port;
  };

  it('fails to connect within the time limit instead of hanging', async () => {
    const producer = connectTo([`127.0.0.1:${await closedPort()}`], {
      connectionTimeout: 500,
      authenticationTimeout: 500,
      retry: { retries: 0 },
    }).producer();
    const startedAt = Date.now();

    await expect(producer.connect()).rejects.toThrow();

    expect(Date.now() - startedAt).toBeLessThan(5000);
  });
});
