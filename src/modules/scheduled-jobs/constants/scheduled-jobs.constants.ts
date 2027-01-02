import { CronExpression } from '@nestjs/schedule';

/** Sends recorded events to Kafka. */
export const OUTBOX_PUBLISHING_JOB = {
  name: 'outbox-publishing',
  schedule: CronExpression.EVERY_SECOND,
} as const;

/** Deletes old published events from the outbox. */
export const OUTBOX_CLEANUP_JOB = {
  name: 'outbox-cleanup',
  schedule: CronExpression.EVERY_HOUR,
} as const;

/** Deletes the sessions that have ended. */
export const SESSION_CLEANUP_JOB = {
  name: 'session-cleanup',
  schedule: CronExpression.EVERY_HOUR,
} as const;

/** Expires the holds that were not paid in time. */
export const HOLD_EXPIRY_JOB = {
  name: 'hold-expiry',
  schedule: CronExpression.EVERY_MINUTE,
} as const;

/** Confirms paid holds, and collects and returns money. */
export const PAYMENT_RECONCILIATION_JOB = {
  name: 'payment-reconciliation',
  schedule: CronExpression.EVERY_MINUTE,
} as const;
