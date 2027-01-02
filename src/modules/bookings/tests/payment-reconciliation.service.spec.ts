import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { Secrets } from '../../../core/secrets/secrets';
import {
  PaymentGatewayUnavailableError,
  PaymentRefusedError,
} from '../../payments/errors/payment.errors';
import type { PaymentChecksService } from '../../payments/services/payment-checks.service';
import type { PaymentsService } from '../../payments/services/payments.service';
import {
  MAX_CHECKED_PAYMENTS,
  RECONCILIATION_RUN_LIMIT_MS,
} from '../constants/reconciliation.constants';
import type { BookingLifecycleService } from '../services/booking-lifecycle.service';
import { PaymentReconciliationService } from '../services/payment-reconciliation.service';

const MINUTE = 60_000;

// Which payments a run checks, and when it checks them again. What happens to
// the money is tested against PostgreSQL in test/integration.
describe('PaymentReconciliationService', () => {
  const claimNext = jest.fn();
  const scheduleNext = jest.fn();
  const askStatus = jest.fn();
  const collect = jest.fn();
  let error: jest.SpyInstance;

  const payment = (id: string, gateway = 'one') => ({
    id,
    gateway,
    bookingId: 'booking',
    status: 'RESERVED',
    checkAttempts: 1,
  });

  const createService = (isOn = true) => {
    const now = new Date();
    const query = (row: object) => ({
      where: () => ({ first: async () => row }),
    });
    const sql = () => ({ returnsRow: () => ({ build: () => ({}) }) });
    const client = {
      query: async () => [{ now }],
      raw: { sql },
      orm: {
        public: {
          Booking: query({
            status: 'CONFIRMED',
            startsAt: new Date(now.getTime() + MINUTE),
            updatedAt: now,
          }),
          Payment: query(payment('saved')),
        },
      },
    };
    const secrets = new Secrets(
      3000,
      'postgresql://unused.test/db',
      15,
      'mock',
      ['127.0.0.1:1'],
      false,
      false,
      false,
      isOn,
    );
    return new PaymentReconciliationService(
      secrets,
      { client } as unknown as PrismaService,
      { claimNext, scheduleNext } as unknown as PaymentChecksService,
      {
        askStatus,
        collect,
        saveStatus: async () => payment('saved'),
      } as unknown as PaymentsService,
      {} as BookingLifecycleService,
    );
  };

  const checked = () => askStatus.mock.calls.map(([{ id }]) => id);

  beforeEach(() => {
    claimNext
      .mockReset()
      .mockResolvedValueOnce(payment('a'))
      .mockResolvedValueOnce(payment('b'))
      .mockResolvedValueOnce(payment('c', 'two'))
      .mockResolvedValue(null);
    scheduleNext.mockReset().mockResolvedValue(true);
    askStatus
      .mockReset()
      .mockResolvedValue({ kind: 'status', status: 'RESERVED' });
    collect.mockReset().mockResolvedValue(undefined);
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    error = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('checks payments until none is due', async () => {
    await createService().reconcile();
    expect(checked()).toEqual(['a', 'b', 'c']);
    expect(scheduleNext).toHaveBeenCalledTimes(3);
  });

  it('does nothing when it is turned off', async () => {
    await createService(false).reconcile();
    expect(claimNext).not.toHaveBeenCalled();
  });

  it('asks an unavailable gateway nothing more in the same run', async () => {
    askStatus.mockRejectedValueOnce(new PaymentGatewayUnavailableError());
    const skipped: string[][] = [];
    const claim = claimNext.getMockImplementation()!;
    claimNext.mockReset().mockImplementation(async (gateways: string[]) => {
      skipped.push([...gateways]);
      return skipped.length <= 2 ? payment(`${skipped.length}`) : claim();
    });
    await createService().reconcile();
    expect(skipped).toEqual([[], ['one'], ['one']]);
    expect(scheduleNext.mock.calls[0]![1]).toEqual({
      delayMs: 2 * MINUTE,
      attempts: 2,
    });
  });

  it('keeps asking a gateway that refused one payment', async () => {
    askStatus.mockRejectedValueOnce(new PaymentRefusedError('no'));
    await createService().reconcile();
    expect(claimNext).toHaveBeenLastCalledWith([]);
    expect(checked()).toEqual(['a', 'b', 'c']);
  });

  it('continues after a check that fails unexpectedly, and leaves its claim', async () => {
    const failure = new Error('connection lost');
    askStatus.mockRejectedValueOnce(failure);
    await createService().reconcile();
    expect(checked()).toEqual(['a', 'b', 'c']);
    expect(error).toHaveBeenCalledWith(expect.any(String), failure);
    expect(scheduleNext).toHaveBeenCalledTimes(2);
  });

  it('leaves what does not fit in one run to the next', async () => {
    claimNext.mockReset().mockResolvedValue(payment('a'));
    await createService().reconcile();
    expect(askStatus).toHaveBeenCalledTimes(MAX_CHECKED_PAYMENTS);
  });

  it('claims nothing more after a shutdown begins, but finishes the current one', async () => {
    const service = createService();
    collect.mockImplementationOnce(async () => service.onModuleDestroy());
    await service.reconcile();
    expect(checked()).toEqual(['a']);
    expect(scheduleNext).toHaveBeenCalledTimes(1);
  });

  it('claims nothing more when the run has taken too long', async () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    collect.mockImplementationOnce(async () => {
      clock.mockReturnValue(start + RECONCILIATION_RUN_LIMIT_MS);
    });
    await createService().reconcile();
    expect(checked()).toEqual(['a']);
  });
});
