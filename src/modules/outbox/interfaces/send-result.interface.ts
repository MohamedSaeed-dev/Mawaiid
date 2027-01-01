import type { OutboxEvent } from '../types/outbox-event.type';

/** What happened to the events of one resource in a round. */
export interface SendResult {
  /** The ids of the events that Kafka confirmed. */
  sent: string[];
  /** The event that stopped the others, because it cannot be sent as it is. */
  refused?: OutboxEvent;
  /** Whether Kafka could not be reached. */
  unavailable?: boolean;
}
