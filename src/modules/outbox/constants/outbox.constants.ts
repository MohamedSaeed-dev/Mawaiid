/** The most resources and events that one round takes. */
export const MAX_ROUND_RESOURCES = 20;
export const MAX_ROUND_EVENTS = 100;

/** After this, a round sends nothing new, so that it ends even if Kafka is slow. */
export const ROUND_SEND_LIMIT_MS = 10_000;

/**
 * When PostgreSQL ends the transaction of a publisher that stopped responding.
 * It must be longer than connecting to Kafka, the limit above and the last send
 * take together.
 */
export const ROUND_IDLE_LIMIT_MS = 60_000;

/** The pause while Kafka or the database does not work, at first and at most. */
export const MIN_FAILURE_PAUSE_MS = 1_000;
export const MAX_FAILURE_PAUSE_MS = 30_000;

/** How long a refused event waits, at first and at most. */
export const MIN_REFUSAL_DELAY_MS = 10_000;
export const MAX_REFUSAL_DELAY_MS = 60 * 60 * 1000;
