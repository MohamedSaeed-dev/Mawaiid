import { Logger } from '@nestjs/common';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { Test, type TestingModule } from '@nestjs/testing';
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
import { ScheduledJobsService } from '../services/scheduled-jobs.service';

describe('ScheduledJobsService', () => {
  const deleteOldEvents = jest.fn();
  const deleteEndedSessions = jest.fn();
  const publishWaitingEvents = jest.fn();
  const expireOverdueHolds = jest.fn();
  const reconcile = jest.fn();
  let moduleRef: TestingModule;

  beforeEach(async () => {
    deleteOldEvents.mockReset().mockResolvedValue(undefined);
    deleteEndedSessions.mockReset().mockResolvedValue(undefined);
    publishWaitingEvents.mockReset().mockResolvedValue(undefined);
    expireOverdueHolds.mockReset().mockResolvedValue(undefined);
    reconcile.mockReset().mockResolvedValue(undefined);
    moduleRef = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        ScheduledJobsService,
        { provide: OutboxCleanupService, useValue: { deleteOldEvents } },
        { provide: SessionCleanupService, useValue: { deleteEndedSessions } },
        { provide: HoldExpiryService, useValue: { expireOverdueHolds } },
        { provide: PaymentReconciliationService, useValue: { reconcile } },
        {
          provide: OutboxDispatcherService,
          useValue: { publishWaitingEvents },
        },
      ],
    }).compile();
    await moduleRef.init();
  });

  afterEach(async () => {
    await moduleRef.close();
    jest.restoreAllMocks();
  });

  const outboxCleanup = () =>
    moduleRef.get(SchedulerRegistry).getCronJob(OUTBOX_CLEANUP_JOB.name);

  it('publishes events every second', async () => {
    const job = moduleRef
      .get(SchedulerRegistry)
      .getCronJob(OUTBOX_PUBLISHING_JOB.name);
    const [first, second] = job.nextDates(2);
    expect(second!.diff(first!).as('seconds')).toBe(1);

    const calls = publishWaitingEvents.mock.calls.length;
    await job.fireOnTick();
    expect(publishWaitingEvents.mock.calls.length).toBeGreaterThan(calls);
  });

  it('cleans up the outbox at the start of every hour', async () => {
    const [first, second] = outboxCleanup().nextDates(2);
    expect(first!.minute).toBe(0);
    expect(second!.diff(first!).as('minutes')).toBe(60);

    await outboxCleanup().fireOnTick();
    expect(deleteOldEvents).toHaveBeenCalledTimes(1);
  });

  it('deletes ended sessions every hour', async () => {
    const job = moduleRef
      .get(SchedulerRegistry)
      .getCronJob(SESSION_CLEANUP_JOB.name);
    const [first, second] = job.nextDates(2);
    expect(second!.diff(first!).as('minutes')).toBe(60);

    await job.fireOnTick();
    expect(deleteEndedSessions).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['expires holds', HOLD_EXPIRY_JOB.name, expireOverdueHolds],
    ['reconciles payments', PAYMENT_RECONCILIATION_JOB.name, reconcile],
  ])('%s every minute', async (_, name, work) => {
    const job = moduleRef.get(SchedulerRegistry).getCronJob(name);
    const [first, second] = job.nextDates(2);
    expect(second!.diff(first!).as('seconds')).toBe(60);

    const calls = work.mock.calls.length;
    await job.fireOnTick();
    expect(work.mock.calls.length).toBeGreaterThan(calls);
  });

  it('skips a run while the one before it is still working', async () => {
    let finish!: () => void;
    deleteOldEvents.mockReturnValueOnce(
      new Promise<void>((resolve) => (finish = resolve)),
    );
    const firstRun = outboxCleanup().fireOnTick();
    await outboxCleanup().fireOnTick();
    expect(deleteOldEvents).toHaveBeenCalledTimes(1);

    finish();
    await firstRun;
    await outboxCleanup().fireOnTick();
    expect(deleteOldEvents).toHaveBeenCalledTimes(2);
  });

  it('logs a failed run, and runs again the next time', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    const error = new Error('no connection');
    deleteOldEvents.mockRejectedValueOnce(error);

    await outboxCleanup().fireOnTick();
    expect(logged).toHaveBeenCalledWith(error);

    await outboxCleanup().fireOnTick();
    expect(deleteOldEvents).toHaveBeenCalledTimes(2);
  });
});
