import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { OutboxCleanupService } from '../../outbox/services/outbox-cleanup.service';
import { OUTBOX_CLEANUP_JOB } from '../constants/scheduled-jobs.constants';

/**
 * Starts every recurring job of the application. Each method only calls the
 * module that does the work.
 *
 * Every instance of the application runs every job, so the work itself must be
 * safe with several instances. With waitForCompletion, runs of one job never
 * overlap in one instance, and a shutdown waits for the current run before the
 * database connection closes. The scheduler logs a failure, and the next run
 * tries again.
 */
@Injectable()
export class ScheduledJobsService {
  constructor(private readonly outboxCleanup: OutboxCleanupService) {}

  @Cron(OUTBOX_CLEANUP_JOB.schedule, {
    name: OUTBOX_CLEANUP_JOB.name,
    waitForCompletion: true,
  })
  async cleanUpOutbox(): Promise<void> {
    await this.outboxCleanup.deleteOldEvents();
  }
}
