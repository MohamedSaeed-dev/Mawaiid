import { CronExpression } from '@nestjs/schedule';

/** Deletes old published events from the outbox. */
export const OUTBOX_CLEANUP_JOB = {
  name: 'outbox-cleanup',
  schedule: CronExpression.EVERY_HOUR,
} as const;
