/** Kafka did not confirm the event in time. It may still have received it. */
export class KafkaUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Kafka is not available', { cause });
  }
}

/** The message can never be used, however often it is read. */
export class UnreadableEventError extends Error {
  constructor(reason: string, cause?: unknown) {
    super(`The event cannot be read: ${reason}`, { cause });
  }
}

/** Kafka answered that it does not accept this event. */
export class EventRefusedError extends Error {
  constructor(eventId: string, cause: unknown) {
    super(`Kafka refused event ${eventId}`, { cause });
  }
}
