import { ConstraintType } from '../../../core/database/enums/constraint-type.enum';
import type { RequiredConstraint } from '../../../core/database/interfaces/required-constraint.interface';

/** The longest time one booking can take. */
export const MAX_BOOKING_HOURS = 24;

/** The longest period that one availability request can cover. */
export const MAX_AVAILABILITY_DAYS = 31;

/** How long a request waits for other requests for the same resource. */
export const LOCK_TIMEOUT_MS = 3000;

/** How often a transaction is tried again after a database deadlock. */
export const MAX_DEADLOCK_RETRIES = 2;

/** How many lapsed holds one run of the background job expires. */
export const MAX_EXPIRED_HOLDS = 500;

/** After this long, a run starts no other resource and leaves it to the next. */
export const EXPIRY_RUN_LIMIT_MS = 50_000;

/** The shortest and longest random wait before such a retry. */
export const MIN_RETRY_DELAY_MS = 10;
export const MAX_RETRY_DELAY_MS = 100;

/** The database constraint that rejects overlapping bookings. */
export const NO_OVERLAP_CONSTRAINT = 'booking_no_overlap';

/** The database constraint that rejects a repeated idempotency key. */
export const IDEMPOTENCY_KEY_CONSTRAINT = 'bookings_idempotency_key_key';

/** The application does not start on a database without these. */
export const REQUIRED_CONSTRAINTS: readonly RequiredConstraint[] = [
  {
    table: 'bookings',
    name: NO_OVERLAP_CONSTRAINT,
    type: ConstraintType.Exclusion,
  },
  {
    table: 'bookings',
    name: IDEMPOTENCY_KEY_CONSTRAINT,
    type: ConstraintType.Unique,
  },
];

/** Injection token for the group id, so that tests can use their own group. */
export const BOOKING_HISTORY_GROUP = Symbol('BOOKING_HISTORY_GROUP');

/**
 * Kafka saves how far the history has read under this name. With another name
 * it would read every message again.
 */
export const BOOKING_HISTORY_GROUP_ID = 'booking-history';

/** When a client should try again after a 503 answer. */
export const RETRY_AFTER_SECONDS = 3;

/** How long the payment of a confirmed booking waits for its next check. */
export const DAILY_CHECK_MS = 24 * 60 * 60 * 1000;
