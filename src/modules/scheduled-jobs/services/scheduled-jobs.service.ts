import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SessionCleanupService } from '../../../core/auth/services/session-cleanup.service';
import { HoldExpiryService } from '../../bookings/services/hold-expiry.service';
import { PaymentReconciliationService } from '../../bookings/services/payment-reconciliation.service';
import { OutboxCleanupService } from '../../outbox/services/outbox-cleanup.service';
import { OutboxDispatcherService } from '../../outbox/services/outbox-dispatcher.service';
import {
  HOLD_EXPIRY_JOB,
  OUTBOX_CLEANUP_JOB,
  OUTBOX_PUBLISHING_JOB,
  PAYMENT_RECONCILIATION_JOB,
  SESSION_CLEANUP_JOB,
} from '../constants/scheduled-jobs.constants';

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
  constructor(
    private readonly outboxDispatcher: OutboxDispatcherService,
    private readonly outboxCleanup: OutboxCleanupService,
    private readonly sessionCleanup: SessionCleanupService,
    private readonly holdExpiry: HoldExpiryService,
    private readonly reconciliation: PaymentReconciliationService,
  ) {}

  @Cron(OUTBOX_PUBLISHING_JOB.schedule, {
    name: OUTBOX_PUBLISHING_JOB.name,
    waitForCompletion: true,
  })
  async publishOutbox(): Promise<void> {
    await this.outboxDispatcher.publishWaitingEvents();
  }

  @Cron(OUTBOX_CLEANUP_JOB.schedule, {
    name: OUTBOX_CLEANUP_JOB.name,
    waitForCompletion: true,
  })
  async cleanUpOutbox(): Promise<void> {
    await this.outboxCleanup.deleteOldEvents();
  }

  @Cron(SESSION_CLEANUP_JOB.schedule, {
    name: SESSION_CLEANUP_JOB.name,
    waitForCompletion: true,
  })
  async cleanUpSessions(): Promise<void> {
    await this.sessionCleanup.deleteEndedSessions();
  }

  @Cron(HOLD_EXPIRY_JOB.schedule, {
    name: HOLD_EXPIRY_JOB.name,
    waitForCompletion: true,
  })
  async expireHolds(): Promise<void> {
    await this.holdExpiry.expireOverdueHolds();
  }

  @Cron(PAYMENT_RECONCILIATION_JOB.schedule, {
    name: PAYMENT_RECONCILIATION_JOB.name,
    waitForCompletion: true,
  })
  async reconcilePayments(): Promise<void> {
    await this.reconciliation.reconcile();
  }
}
