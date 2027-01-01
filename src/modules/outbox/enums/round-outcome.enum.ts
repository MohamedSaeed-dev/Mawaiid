/** How a round of the publisher ended. */
export enum RoundOutcome {
  /** Nothing else was waiting. */
  Done = 'DONE',
  /** The round was full, so more events are probably waiting. */
  Full = 'FULL',
  /** Kafka could not be reached. */
  KafkaUnavailable = 'KAFKA_UNAVAILABLE',
}
