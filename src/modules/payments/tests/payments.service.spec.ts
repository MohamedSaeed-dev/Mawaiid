import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { PaymentMismatch } from '../enums/payment-mismatch.enum';
import {
  PaymentGatewayUnavailableError,
  PaymentRefusedError,
} from '../errors/payment.errors';
import type { PaymentGatewaysService } from '../services/payment-gateways.service';
import { PaymentsService } from '../services/payments.service';
import type { Payment } from '../types/payment.type';
import type { PaymentStatus } from '../types/payment-status.type';

describe('PaymentsService.askStatus', () => {
  const read = jest.fn();
  const giveBack = jest.fn();
  const service = new PaymentsService(
    {} as PrismaService,
    {
      named: () => ({ read, giveBack }),
    } as unknown as PaymentGatewaysService,
  );

  const payment = (status: PaymentStatus, gatewayPaymentId = 'there') =>
    ({
      id: '1',
      gateway: 'mock',
      gatewayPaymentId: gatewayPaymentId || null,
      amountMinor: 10000,
      currency: 'SAR',
      status,
    }) as Payment;

  const gatewaySays = (status: PaymentStatus, change = {}) =>
    read.mockResolvedValue({
      status,
      amountMinor: 10000,
      currency: 'SAR',
      ...change,
    });

  beforeEach(() => {
    read.mockReset();
    giveBack.mockReset();
    jest.spyOn(Logger.prototype, 'error').mockReturnValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['PENDING', 'PENDING'],
    ['PENDING', 'RESERVED'],
    ['PENDING', 'FAILED'],
    ['RESERVED', 'RESERVED'],
    ['RESERVED', 'COLLECTED'],
    ['RESERVED', 'RELEASED'],
    ['RESERVED', 'FAILED'],
    ['COLLECTED', 'COLLECTED'],
    ['COLLECTED', 'REFUNDED'],
  ] as const)(
    'asks about a payment saved as %s, and reports %s',
    async (saved, status) => {
      gatewaySays(status);
      expect(await service.askStatus(payment(saved))).toEqual({
        kind: 'status',
        status,
      });
      expect(read).toHaveBeenCalledWith('there');
    },
  );

  it.each([
    ['RESERVED', 'PENDING'],
    ['COLLECTED', 'PENDING'],
    ['COLLECTED', 'RESERVED'],
    ['COLLECTED', 'RELEASED'],
    ['COLLECTED', 'FAILED'],
  ] as const)(
    'reports a mismatch when %s is saved and the gateway says %s',
    async (saved, status) => {
      gatewaySays(status);
      expect(await service.askStatus(payment(saved))).toEqual({
        kind: 'mismatch',
        reason: PaymentMismatch.OtherStatus,
      });
    },
  );

  it.each(['RESERVED', 'COLLECTED'] as const)(
    'never reports a payment saved as %s as failed when the gateway does not know it',
    async (saved) => {
      read.mockRejectedValue(new PaymentRefusedError('unknown'));
      expect(await service.askStatus(payment(saved))).toEqual({
        kind: 'mismatch',
        reason: PaymentMismatch.UnknownPayment,
      });
    },
  );

  it.each([{ amountMinor: 1 }, { currency: 'USD' }])(
    'reports a paid payment that the gateway has with %p, and returns no money',
    async (change) => {
      gatewaySays('COLLECTED', change);
      expect(await service.askStatus(payment('COLLECTED'))).toEqual({
        kind: 'mismatch',
        reason: PaymentMismatch.OtherAmount,
      });
      expect(giveBack).not.toHaveBeenCalled();
    },
  );

  it('treats a pending payment as a confirmation does', async () => {
    read.mockRejectedValue(new PaymentRefusedError('unknown'));
    expect(await service.askStatus(payment('PENDING'))).toEqual({
      kind: 'status',
      status: 'FAILED',
    });
    gatewaySays('RESERVED', { amountMinor: 1 });
    giveBack.mockResolvedValue('RELEASED');
    expect(await service.askStatus(payment('PENDING'))).toEqual({
      kind: 'status',
      status: 'RELEASED',
    });
  });

  it('asks nothing about a payment that never started at the gateway', async () => {
    expect(await service.askStatus(payment('PENDING', ''))).toEqual({
      kind: 'status',
      status: 'PENDING',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['PENDING', 'RESERVED', 'COLLECTED'] as const)(
    'passes on that the gateway is unavailable for a payment saved as %s',
    async (saved) => {
      read.mockRejectedValue(new PaymentGatewayUnavailableError());
      await expect(service.askStatus(payment(saved))).rejects.toThrow(
        PaymentGatewayUnavailableError,
      );
    },
  );
});
