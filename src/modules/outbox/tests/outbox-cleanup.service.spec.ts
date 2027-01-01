import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import {
  CLEANUP_BATCH_SIZE,
  CLEANUP_INTERVAL_MS,
} from '../constants/retention.constants';
import { OutboxCleanupService } from '../services/outbox-cleanup.service';

// When it runs and when it stops. Which events the statement deletes is tested
// against PostgreSQL in test/integration.
describe('OutboxCleanupService', () => {
  const query = jest.fn();
  const build = () => ({});
  const sql = () => ({ returnsRow: () => ({ build }) });
  let cleanup: OutboxCleanupService;
  let logError: jest.SpyInstance;

  const deletes = (count: number) => Promise.resolve([{ count }]);

  beforeEach(() => {
    jest.useFakeTimers();
    query.mockReset().mockImplementation(() => deletes(0));
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    logError = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    cleanup = new OutboxCleanupService({
      client: { query, raw: { sql } },
    } as unknown as PrismaService);
  });

  afterEach(async () => {
    await cleanup.beforeApplicationShutdown();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('continues while batches are full, and counts every event', async () => {
    query
      .mockImplementationOnce(() => deletes(CLEANUP_BATCH_SIZE))
      .mockImplementationOnce(() => deletes(CLEANUP_BATCH_SIZE))
      .mockImplementationOnce(() => deletes(3));
    await expect(cleanup.deleteOldEvents()).resolves.toBe(
      2 * CLEANUP_BATCH_SIZE + 3,
    );
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('runs at startup, and again after each interval', async () => {
    cleanup.onApplicationBootstrap();
    expect(query).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS - 1);
    expect(query).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    expect(query).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('logs a failure and still runs the next time', async () => {
    const error = new Error('no connection');
    query.mockImplementationOnce(() => Promise.reject(error));
    cleanup.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(0);
    expect(logError).toHaveBeenCalledWith(expect.any(String), error);

    await jest.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('finishes the current batch at shutdown, and starts nothing after it', async () => {
    let finishBatch!: () => void;
    query.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishBatch = () => resolve([{ count: CLEANUP_BATCH_SIZE }]);
        }),
    );
    cleanup.onApplicationBootstrap();

    let stopped = false;
    const stopping = cleanup
      .beforeApplicationShutdown()
      .then(() => (stopped = true));
    await jest.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);

    finishBatch();
    await stopping;
    await jest.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS);
    expect(query).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('can shut down without having started', async () => {
    await expect(cleanup.beforeApplicationShutdown()).resolves.toBeUndefined();
  });
});
