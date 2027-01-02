import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../database/services/prisma.service';
import { SESSION_CLEANUP_BATCH_SIZE } from '../constants/auth.constants';
import { SessionCleanupService } from '../services/session-cleanup.service';

// How many batches it deletes. Which sessions the statement deletes is tested
// against PostgreSQL in test/integration.
describe('SessionCleanupService', () => {
  const query = jest.fn();
  const sql = () => ({ returnsRow: () => ({ build: () => ({}) }) });
  const cleanup = new SessionCleanupService({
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
      .mockResolvedValueOnce([{ count: SESSION_CLEANUP_BATCH_SIZE }])
      .mockResolvedValueOnce([{ count: 3 }]);
    await cleanup.deleteEndedSessions();
    expect(query).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith('Deleted 1003 ended sessions');
  });

  it('stops and stays quiet when there is nothing to delete', async () => {
    query.mockResolvedValueOnce([{ count: 0 }]);
    await cleanup.deleteEndedSessions();
    expect(query).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });
});
