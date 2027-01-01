import { setTimeout as wait } from 'node:timers/promises';
import type { KafkaJS } from '@confluentinc/kafka-javascript';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Secrets } from '../../../core/secrets/secrets';
import { EVENTS_TOPIC, TOPIC_REFRESH_MS } from '../constants/events.constants';
import { UnreadableEventError } from '../errors/events.errors';
import { createKafka, createTopic } from '../kafka';
import { consumerRetryDelayMs, parseEvent } from '../rules/consumer-rules';
import type { EventHandler } from '../types/event-handler.type';

/** Reads events from Kafka and gives them to a handler, one at a time. */
@Injectable()
export class EventConsumerService implements BeforeApplicationShutdown {
  private readonly log = new Logger(EventConsumerService.name);
  private readonly kafka: KafkaJS.Kafka;
  private readonly stopping = new AbortController();
  private readonly running: Promise<void>[] = [];

  constructor(
    secrets: Secrets,
    @Inject(EVENTS_TOPIC) private readonly topic: string,
  ) {
    this.kafka = createKafka(secrets);
  }

  /**
   * Starts reading in the background, so the application also starts while
   * Kafka is down. Consumers with the same group id share the events, and a new
   * group starts with the oldest event that Kafka still has.
   */
  consume(groupId: string, handle: EventHandler): void {
    this.running.push(this.keepConsuming(groupId, handle));
  }

  /**
   * Waits for the event that is being handled. It runs before the database
   * connection closes, because that happens in onApplicationShutdown.
   */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping.abort();
    await Promise.all(this.running);
  }

  /** Connects, again and again if needed, and reads until the shutdown. */
  private async keepConsuming(
    groupId: string,
    handle: EventHandler,
  ): Promise<void> {
    for (let failures = 1; !this.stopping.signal.aborted; failures++) {
      // A consumer whose connection failed cannot connect again.
      const consumer = this.kafka.consumer({
        kafkaJS: {
          groupId,
          fromBeginning: true,
          allowAutoTopicCreation: false,
          metadataMaxAge: TOPIC_REFRESH_MS,
        },
      });
      try {
        await createTopic(this.kafka, this.topic);
        await consumer.connect();
        await consumer.subscribe({ topic: this.topic });
        // The client saves the position only for messages that were handled.
        // From here on it also connects again by itself.
        await consumer.run({ eachMessage: this.createReader(handle) });
        await this.untilStopping();
      } catch (error) {
        this.log.warn(
          `Cannot read events for ${groupId} yet: ${String(error)}`,
        );
      } finally {
        await this.disconnect(consumer);
      }
      await this.pause(failures);
    }
  }

  private createReader(handle: EventHandler): KafkaJS.EachMessageHandler {
    let failures = 0;
    return async ({ topic, partition, message }) => {
      const position = `${topic}, partition ${partition}, offset ${message.offset}`;
      try {
        await handle(parseEvent(message.value));
        failures = 0;
      } catch (error) {
        if (error instanceof UnreadableEventError) {
          // Waiting for it would block every later event of the partition.
          this.log.error(`Skipped a message (${position}): ${error.message}`);
          return;
        }
        failures++;
        this.log.error(
          `Could not handle an event (${position}), trying again`,
          error instanceof Error ? error.stack : String(error),
        );
        await this.pause(failures);
        // Makes the client read the same message again.
        throw error;
      }
    };
  }

  /** Waits longer after each failure, but never delays the shutdown. */
  private async pause(failures: number): Promise<void> {
    const { signal } = this.stopping;
    try {
      await wait(consumerRetryDelayMs(failures), undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  private async untilStopping(): Promise<void> {
    const { signal } = this.stopping;
    if (signal.aborted) return;
    await new Promise((resolve) =>
      signal.addEventListener('abort', resolve, { once: true }),
    );
  }

  private async disconnect(consumer: KafkaJS.Consumer): Promise<void> {
    try {
      await consumer.disconnect();
    } catch (error) {
      this.log.warn(`Could not disconnect from Kafka: ${String(error)}`);
    }
  }
}
