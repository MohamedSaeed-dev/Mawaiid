import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { Secrets } from '../../../core/secrets/secrets';
import { OutboxService } from '../../outbox/services/outbox.service';
import { PaymentChecksService } from '../../payments/services/payment-checks.service';
import { EXPIRY_RUN_LIMIT_MS } from '../constants/booking.constants';
import { BookingBusyError } from '../errors/booking.errors';
import { BookingEventsService } from '../services/booking-events.service';
import { HoldExpiryService } from '../services/hold-expiry.service';
import type { ResourceTransactionService } from '../services/resource-transaction.service';

// Which resources a run handles. What happens to their holds is tested against
// PostgreSQL in test/integration.
describe('HoldExpiryService', () => {
  const run = jest.fn();
  const findHolds = jest.fn();
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  const createService = (holdExpiry = true) => {
    const query: Record<string, unknown> = { all: findHolds };
    for (const step of ['where', 'orderBy', 'limit', 'select']) {
      query[step] = () => query;
    }
    const sql = () => ({ returnsRow: () => ({ build: () => ({}) }) });
    const client = {
      query: async () => [{ now: new Date() }],
      raw: { sql },
      orm: { public: { Booking: query } },
    };
    const prisma = { client } as unknown as PrismaService;
    return new HoldExpiryService(
      new Secrets(
        3000,
        'postgresql://unused.test/db',
        15,
        'mock',
        ['127.0.0.1:1'],
        false,
        false,
        holdExpiry,
      ),
      prisma,
      { run } as unknown as ResourceTransactionService,
      new BookingEventsService(new OutboxService()),
      new PaymentChecksService(prisma),
    );
  };

  const resources = () => run.mock.calls.map(([resourceId]) => resourceId);

  beforeEach(() => {
    run.mockReset().mockResolvedValue([{}]);
    findHolds.mockReset().mockResolvedValue([
      { id: '1', resourceId: 'a' },
      { id: '2', resourceId: 'b' },
      { id: '3', resourceId: 'a' },
      { id: '4', resourceId: 'c' },
    ]);
    log = jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    error = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('locks each resource once', async () => {
    await createService().expireOverdueHolds();
    expect(resources()).toEqual(['a', 'b', 'c']);
    expect(log).toHaveBeenCalledWith('Expired 3 holds');
  });

  it('does nothing when it is turned off', async () => {
    await createService(false).expireOverdueHolds();
    expect(findHolds).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('stays quiet when nothing is overdue', async () => {
    findHolds.mockResolvedValue([]);
    await createService().expireOverdueHolds();
    expect(run).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('continues after a resource that is busy or fails', async () => {
    const failure = new Error('connection lost');
    run
      .mockRejectedValueOnce(new BookingBusyError(new Error('lock timeout')))
      .mockRejectedValueOnce(failure);
    await createService().expireOverdueHolds();
    expect(resources()).toEqual(['a', 'b', 'c']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.any(String), failure);
  });

  it('starts no other resource after a shutdown begins', async () => {
    const service = createService();
    run.mockImplementationOnce(async () => {
      service.onModuleDestroy();
      return [{}];
    });
    await service.expireOverdueHolds();
    expect(resources()).toEqual(['a']);
  });

  it('starts no other resource when the run has taken too long', async () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    run.mockImplementationOnce(async () => {
      clock.mockReturnValue(start + EXPIRY_RUN_LIMIT_MS);
      return [{}];
    });
    await createService().expireOverdueHolds();
    expect(resources()).toEqual(['a']);
  });
});
