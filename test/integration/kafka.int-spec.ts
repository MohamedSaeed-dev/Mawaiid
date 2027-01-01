import { randomUUID } from 'node:crypto';
import { Kafka, logLevel } from 'kafkajs';

// Proves that the kafkajs client works with the broker in docker-compose.yml.
describe('Kafka broker', () => {
  const kafka = new Kafka({
    clientId: 'mawaiid-integration-test',
    brokers: (process.env['KAFKA_BROKERS'] ?? '').split(','),
    logLevel: logLevel.NOTHING,
  });
  const topic = `test-${randomUUID()}`;
  const groupId = `group-${topic}`;
  const admin = kafka.admin();
  const producer = kafka.producer();
  const consumer = kafka.consumer({ groupId });

  beforeAll(async () => {
    await Promise.all([
      admin.connect(),
      producer.connect(),
      consumer.connect(),
    ]);
    await admin.createTopics({ topics: [{ topic }], waitForLeaders: true });
  });

  afterAll(async () => {
    await consumer.disconnect();
    await admin.deleteGroups([groupId]);
    await admin.deleteTopics({ topics: [topic] });
    await Promise.all([producer.disconnect(), admin.disconnect()]);
  });

  it('delivers a produced message to a consumer', async () => {
    await producer.send({ topic, messages: [{ key: 'k', value: 'hello' }] });

    await consumer.subscribe({ topic, fromBeginning: true });
    const received = await new Promise<string>((resolve, reject) => {
      consumer
        .run({
          eachMessage: async ({ message }) => {
            resolve(`${message.key?.toString()}=${message.value?.toString()}`);
          },
        })
        .catch(reject);
    });

    expect(received).toBe('k=hello');
  });
});
