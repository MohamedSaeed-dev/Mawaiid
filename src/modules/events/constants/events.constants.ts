/** Injection token for the topic name, so that tests can use their own topic. */
export const EVENTS_TOPIC = Symbol('EVENTS_TOPIC');

export const BOOKING_EVENTS_TOPIC = 'booking-events';

/**
 * The most consumers of one group that can work at the same time. Changing it
 * later can move a resource to another partition and break its order.
 */
export const EVENTS_TOPIC_PARTITIONS = 6;

/** How long a consumer can be down without missing an event. */
export const EVENTS_TOPIC_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** The limit for opening the connection, and for each of its requests. */
export const CONNECT_TIMEOUT_MS = 5_000;

/** How long Kafka gets to confirm an event, including every retry. */
export const SEND_TIMEOUT_MS = 10_000;

/**
 * The first and longest wait before a consumer tries again. Kafka gives the
 * partitions of a consumer that is busy for minutes to another one, so the
 * longest wait stays far below that.
 */
export const MIN_CONSUMER_RETRY_DELAY_MS = 1_000;
export const MAX_CONSUMER_RETRY_DELAY_MS = 30_000;

/**
 * How often a consumer looks for changes to the topic. Kafka can need a moment
 * to show a new topic, and a consumer that misses it would otherwise read
 * nothing for 5 minutes.
 */
export const TOPIC_REFRESH_MS = 5_000;
