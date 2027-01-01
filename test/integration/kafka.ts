import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { KafkaJS } from '@confluentinc/kafka-javascript';

/** The Kafka brokers in docker-compose.yml. */
export function testKafkaBrokers(): string[] {
  const brokers = process.env['KAFKA_BROKERS'];
  if (!brokers) {
    throw new Error('KAFKA_BROKERS is not set: copy .env.example to .env');
  }
  return brokers.split(',');
}

export function createTestKafka(): KafkaJS.Kafka {
  return new KafkaJS.Kafka({
    kafkaJS: {
      brokers: testKafkaBrokers(),
      logLevel: KafkaJS.logLevel.NOTHING,
    },
  });
}

/** Waits until every partition answers. A new one is not ready at once. */
async function countMessages(
  admin: KafkaJS.Admin,
  topic: string,
): Promise<number> {
  for (;;) {
    const offsets = await admin.fetchTopicOffsets(topic).catch(() => []);
    const counts = offsets.map(({ high }) => Number(high));
    if (counts.length > 0 && counts.every((count) => count >= 0)) {
      return counts.reduce((sum, count) => sum + count, 0);
    }
    await wait(50);
  }
}

/** Reads every message of the topic, in the order of each partition. */
export async function readTopic(
  kafka: KafkaJS.Kafka,
  admin: KafkaJS.Admin,
  topic: string,
) {
  const messages: { key?: string; partition: number; value: unknown }[] = [];
  const count = await countMessages(admin, topic);
  if (count === 0) return messages;

  const groupId = `group-${randomUUID()}`;
  const consumer = kafka.consumer({
    kafkaJS: { groupId, fromBeginning: true },
  });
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
}
