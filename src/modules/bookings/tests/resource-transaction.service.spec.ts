import { setTimeout as wait } from 'node:timers/promises';
import { SqlQueryError } from '@prisma/orm-family-sql/errors';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { BookingBusyError } from '../errors/booking.errors';
import { ResourceTransactionService } from '../services/resource-transaction.service';

jest.mock('node:timers/promises', () => ({ setTimeout: jest.fn() }));

// How it reacts to database errors. The lock and a real deadlock are tested
// against PostgreSQL in test/integration.
describe('ResourceTransactionService', () => {
  const transaction = jest.fn();
  const delay = jest.mocked(wait);
  const transactions = new ResourceTransactionService({
    client: { transaction },
  } as unknown as PrismaService);
  const run = () => transactions.run('resource', () => Promise.resolve());
  const deadlock = new SqlQueryError('deadlock', { sqlState: '40P01' });

  beforeEach(() => {
    transaction.mockReset();
    delay.mockReset();
  });

  it('does not wait when the transaction succeeds', async () => {
    transaction.mockResolvedValue('result');
    await expect(run()).resolves.toBe('result');
    expect(delay).not.toHaveBeenCalled();
  });

  it('waits before each new transaction after a deadlock', async () => {
    const steps: string[] = [];
    transaction.mockImplementation(() => {
      steps.push('transaction');
      return steps.length < 5
        ? Promise.reject(deadlock)
        : Promise.resolve('result');
    });
    delay.mockImplementation(() => {
      steps.push('wait');
      return Promise.resolve();
    });
    await expect(run()).resolves.toBe('result');
    expect(steps).toEqual([
      'transaction',
      'wait',
      'transaction',
      'wait',
      'transaction',
    ]);
    for (const [ms] of delay.mock.calls) {
      expect(ms).toBeGreaterThanOrEqual(10);
      expect(ms).toBeLessThanOrEqual(100);
    }
  });

  it('gives up after two retries, without a last wait', async () => {
    transaction.mockRejectedValue(deadlock);
    await expect(run()).rejects.toThrow(BookingBusyError);
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(delay).toHaveBeenCalledTimes(2);
  });

  it('reports a lock timeout as busy and does not retry', async () => {
    transaction.mockRejectedValue(
      new SqlQueryError('timeout', { sqlState: '55P03' }),
    );
    await expect(run()).rejects.toThrow(BookingBusyError);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('passes on any other error and does not retry', async () => {
    const error = new SqlQueryError('overlap', { sqlState: '23P01' });
    transaction.mockRejectedValue(error);
    await expect(run()).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
