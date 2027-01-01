import { Logger } from '@nestjs/common';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { Test, type TestingModule } from '@nestjs/testing';
import { OutboxCleanupService } from '../../outbox/services/outbox-cleanup.service';
import { OUTBOX_CLEANUP_JOB } from '../constants/scheduled-jobs.constants';
import { ScheduledJobsService } from '../services/scheduled-jobs.service';

describe('ScheduledJobsService', () => {
  const deleteOldEvents = jest.fn();
  let moduleRef: TestingModule;

  beforeEach(async () => {
    deleteOldEvents.mockReset().mockResolvedValue(undefined);
    moduleRef = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        ScheduledJobsService,
        { provide: OutboxCleanupService, useValue: { deleteOldEvents } },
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

  it('cleans up the outbox at the start of every hour', async () => {
    const [first, second] = outboxCleanup().nextDates(2);
    expect(first!.minute).toBe(0);
    expect(second!.diff(first!).as('minutes')).toBe(60);

    await outboxCleanup().fireOnTick();
    expect(deleteOldEvents).toHaveBeenCalledTimes(1);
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
