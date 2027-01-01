/** How long a published event is kept, to investigate a problem. */
export const PUBLISHED_EVENT_RETENTION_DAYS = 7;

/** The pause between two clean-ups. */
export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/** How many events one statement deletes, so that each one stays short. */
export const CLEANUP_BATCH_SIZE = 1_000;
