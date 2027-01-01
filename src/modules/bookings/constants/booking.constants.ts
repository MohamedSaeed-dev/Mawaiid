/** The longest time one booking can take. */
export const MAX_BOOKING_HOURS = 24;

/** How long a request waits for other requests for the same resource. */
export const LOCK_TIMEOUT_MS = 3000;

/** How often a booking is tried again after a database deadlock. */
export const MAX_DEADLOCK_RETRIES = 2;

/** The database constraint that rejects overlapping bookings. */
export const NO_OVERLAP_CONSTRAINT = 'booking_no_overlap';

/** The database constraint that rejects a repeated idempotency key. */
export const IDEMPOTENCY_KEY_CONSTRAINT = 'booking_idempotency_key_key';

/** When a client should try again after a 503 answer. */
export const RETRY_AFTER_SECONDS = 3;
