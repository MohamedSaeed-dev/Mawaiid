import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Secrets } from '../../../core/secrets/secrets';
import {
  CONNECT_TIMEOUT_MS,
  EVENTS_TOPIC,
  EVENTS_TOPIC_PARTITIONS,
  EVENTS_TOPIC_RETENTION_MS,
  SEND_TIMEOUT_MS,
} from '../constants/events.constants';
import type { EventMessageDto } from '../dtos/event-message.dto';
import {
  EventRefusedError,
  KafkaUnavailableError,
} from '../errors/events.errors';
import { isFatal, isRefusal } from '../rules/kafka-error-rules';

/**
 * Sends events to Kafka. It connects when the first event is sent, so the
 * application can start and take bookings while Kafka is down.
 */
@Injectable()
export class EventProducerService implements OnApplicationShutdown {
  private readonly kafka: KafkaJS.Kafka;
  private connection?: Promise<KafkaJS.Producer>;

  constructor(
    secrets: Secrets,
    @Inject(EVENTS_TOPIC) private readonly topic: string,
  ) {
    this.kafka = new KafkaJS.Kafka({
      kafkaJS: {
        clientId: 'mawaiid',
        brokers: [...secrets.kafkaBrokers],
        // The client enforces the sum of these two.
        connectionTimeout: CONNECT_TIMEOUT_MS / 2,
        authenticationTimeout: CONNECT_TIMEOUT_MS / 2,
        // Whoever sends the event decides when to connect again.
        retry: { retries: 0 },
        // Every failure is thrown. The client would also log each attempt.
        logLevel: KafkaJS.logLevel.NOTHING,
      },
    });
  }

  /**
   * Resolves once Kafka has confirmed the event. To keep the events of one
   * resource in order, send the next one only after that.
   */
  async send(event: EventMessageDto): Promise<void> {
    const producer = await this.connect();
    try {
      await producer.send({
        topic: this.topic,
        messages: [{ key: event.resourceId, value: JSON.stringify(event) }],
      });
    } catch (error) {
      if (isRefusal(error)) throw new EventRefusedError(event.eventId, error);
      if (isFatal(error)) await this.disconnect();
      throw new KafkaUnavailableError(error);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.disconnect();
  }

  /** Simultaneous callers share one connection. A failed one is not kept. */
  private async connect(): Promise<KafkaJS.Producer> {
    const connection = (this.connection ??= this.openConnection());
    try {
      return await connection;
    } catch (error) {
      if (this.connection === connection) this.connection = undefined;
      throw new KafkaUnavailableError(error);
    }
  }

  private async openConnection(): Promise<KafkaJS.Producer> {
    await this.createTopic();
    const producer = this.kafka.producer({
      // Kafka drops the copies that the client's own retries can cause.
      kafkaJS: { idempotent: true },
      // The time limit ends the retries, not their number.
      retries: 2_147_483_647,
      'message.timeout.ms': SEND_TIMEOUT_MS,
      // Each send is awaited, so waiting for more messages only adds delay.
      'linger.ms': 0,
    });
    await producer.connect();
    return producer;
  }

  /** Does nothing if the topic exists, even if its settings are different. */
  private async createTopic(): Promise<void> {
    const admin = this.kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        topics: [
          {
            topic: this.topic,
            numPartitions: EVENTS_TOPIC_PARTITIONS,
            configEntries: [
              {
                name: 'retention.ms',
                value: String(EVENTS_TOPIC_RETENTION_MS),
              },
            ],
          },
        ],
        timeout: CONNECT_TIMEOUT_MS,
      });
    } finally {
      await admin.disconnect();
    }
  }

  private async disconnect(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    // A connection that failed has nothing to close.
    const producer = await connection?.catch(() => undefined);
    await producer?.disconnect();
  }
}
