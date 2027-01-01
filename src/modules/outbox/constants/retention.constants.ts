/** How long a published event is kept, to investigate a problem. */
export const PUBLISHED_EVENT_RETENTION_DAYS = 7;

/** How many events one statement deletes, so that each one stays short. */
export const CLEANUP_BATCH_SIZE = 1_000;

/** The name of the scheduled job. */
export const CLEANUP_JOB = 'outbox-cleanup';
