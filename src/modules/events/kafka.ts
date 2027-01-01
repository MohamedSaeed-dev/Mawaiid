import { KafkaJS } from '@confluentinc/kafka-javascript';
import type { Secrets } from '../../core/secrets/secrets';
import {
  CONNECT_TIMEOUT_MS,
  EVENTS_TOPIC_PARTITIONS,
  EVENTS_TOPIC_RETENTION_MS,
} from './constants/events.constants';

/** What the producer and the consumer share. It opens no connection yet. */
export function createKafka(secrets: Secrets): KafkaJS.Kafka {
  return new KafkaJS.Kafka({
    kafkaJS: {
      clientId: 'mawaiid',
      brokers: [...secrets.kafkaBrokers],
      // The client enforces the sum of these two.
      connectionTimeout: CONNECT_TIMEOUT_MS / 2,
      authenticationTimeout: CONNECT_TIMEOUT_MS / 2,
      // Whoever uses the connection decides when to connect again.
      retry: { retries: 0 },
      // Failures to connect or send are thrown, and the client would also log
      // each attempt. It hides that a running consumer has lost Kafka, too.
      logLevel: KafkaJS.logLevel.NOTHING,
    },
  });
}

/** Does nothing if the topic exists, even if its settings are different. */
export async function createTopic(
  kafka: KafkaJS.Kafka,
  topic: string,
): Promise<void> {
  const admin = kafka.admin();
  await admin.connect();
  try {
    await admin.createTopics({
      topics: [
        {
          topic,
          numPartitions: EVENTS_TOPIC_PARTITIONS,
          configEntries: [
            { name: 'retention.ms', value: String(EVENTS_TOPIC_RETENTION_MS) },
          ],
        },
      ],
      timeout: CONNECT_TIMEOUT_MS,
    });
  } finally {
    await admin.disconnect();
  }
}
