import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { CLEANUP_BATCH_SIZE } from '../constants/retention.constants';
import { OutboxCleanupService } from '../services/outbox-cleanup.service';

// How many batches it deletes. The schedule, and which events the statement
// deletes, are tested with the application and PostgreSQL in test/integration.
describe('OutboxCleanupService', () => {
  const query = jest.fn();
  const sql = () => ({ returnsRow: () => ({ build: () => ({}) }) });
  const cleanup = new OutboxCleanupService({
    client: { query, raw: { sql } },
  } as unknown as PrismaService);
  let log: jest.SpyInstance;

  beforeEach(() => {
    query.mockReset();
    log = jest.spyOn(Logger.prototype, 'log').mockReturnValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('continues while batches are full, and logs the total', async () => {
    query
      .mockResolvedValueOnce([{ count: CLEANUP_BATCH_SIZE }])
      .mockResolvedValueOnce([{ count: CLEANUP_BATCH_SIZE }])
      .mockResolvedValueOnce([{ count: 3 }]);
    await cleanup.deleteOldEvents();
    expect(query).toHaveBeenCalledTimes(3);
    expect(log).toHaveBeenCalledWith('Deleted 2003 old published events');
  });

  it('stops and stays quiet when there is nothing to delete', async () => {
    query.mockResolvedValueOnce([{ count: 0 }]);
    await cleanup.deleteOldEvents();
    expect(query).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('passes a failure on to the scheduler, which logs it', async () => {
    const error = new Error('no connection');
    query.mockRejectedValueOnce(error);
    await expect(cleanup.deleteOldEvents()).rejects.toBe(error);
  });
});
