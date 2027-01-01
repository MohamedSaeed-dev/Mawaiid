import { randomUUID } from 'node:crypto';
import {
  PaymentGatewayUnavailableError,
  PaymentRefusedError,
} from '../errors/payment.errors';
import type { PaymentGateway } from '../interfaces/payment-gateway.interface';
import type { PaymentStatus } from '../types/payment-status.type';

/** What a gateway's own test supplies to run the shared tests. */
export interface PaymentGatewayFixture {
  gateway: PaymentGateway;
  /** Brings a started payment to a status by doing the customer's part. */
  customer(
    gatewayPaymentId: string,
    action: 'has not paid' | 'pays' | 'is declined',
  ): Promise<void>;
  /** COLLECTED for a gateway that cannot reserve an amount. */
  statusWhenPaid: Extract<PaymentStatus, 'RESERVED' | 'COLLECTED'>;
  /**
   * The same gateway with a transport that accepts requests and never answers,
   * and the short timeout it was configured with. Null only for a gateway that
   * makes no outside calls.
   */
  neverAnswers: { gateway: PaymentGateway; timeoutMs: number } | null;
}

/** Time for the code around a timeout to run on a busy computer. */
const TIMEOUT_MARGIN_MS = 1000;

/** The tests that every payment gateway must pass. */
export function testPaymentGateway(
  createFixture: () => PaymentGatewayFixture,
): void {
  const { statusWhenPaid, neverAnswers } = createFixture();
  const returned = statusWhenPaid === 'RESERVED' ? 'RELEASED' : 'REFUNDED';
  let fixture: PaymentGatewayFixture;
  let gateway: PaymentGateway;

  beforeEach(() => {
    fixture = createFixture();
    gateway = fixture.gateway;
  });

  const payment = () => ({
    paymentId: randomUUID(),
    amountMinor: 10000,
    currency: 'SAR',
  });

  const startAnd = async (
    action: Parameters<PaymentGatewayFixture['customer']>[1],
  ): Promise<string> => {
    const id = await gateway.start(payment());
    await fixture.customer(id, action);
    return id;
  };

  const statusOf = async (id: string): Promise<PaymentStatus> =>
    (await gateway.read(id)).status;

  describe('start', () => {
    it('keeps the amount and the currency', async () => {
      const id = await gateway.start(payment());
      expect(await gateway.read(id)).toMatchObject({
        amountMinor: 10000,
        currency: 'SAR',
      });
    });

    it('returns the same payment when it is repeated', async () => {
      const same = payment();
      const id = await gateway.start(same);
      await fixture.customer(id, 'pays');
      expect(await gateway.start(same)).toBe(id);
      expect(await statusOf(id)).toBe(statusWhenPaid);
    });

    it('gives different payments different ids', async () => {
      const ids = [
        await gateway.start(payment()),
        await gateway.start(payment()),
      ];
      expect(new Set(ids).size).toBe(2);
    });
  });

  describe('read', () => {
    it.each([
      ['has not paid', 'PENDING'],
      ['pays', statusWhenPaid],
      ['is declined', 'FAILED'],
    ] as const)('when the customer %s, reports %s', async (action, status) => {
      expect(await statusOf(await startAnd(action))).toBe(status);
    });

    it('refuses an unknown payment', async () => {
      await expect(gateway.read(randomUUID())).rejects.toThrow(
        PaymentRefusedError,
      );
    });
  });

  describe('collect', () => {
    it('collects a paid amount, and can be repeated', async () => {
      const id = await startAnd('pays');
      await gateway.collect(id);
      await gateway.collect(id);
      expect(await statusOf(id)).toBe('COLLECTED');
    });

    it.each(['has not paid', 'is declined'] as const)(
      'is refused when the customer %s',
      async (action) => {
        const id = await startAnd(action);
        const before = await statusOf(id);
        await expect(gateway.collect(id)).rejects.toThrow(PaymentRefusedError);
        expect(await statusOf(id)).toBe(before);
      },
    );

    it('is refused after the amount was given back', async () => {
      const id = await startAnd('pays');
      await gateway.giveBack(id);
      await expect(gateway.collect(id)).rejects.toThrow(PaymentRefusedError);
      expect(await statusOf(id)).toBe(returned);
    });
  });

  describe('giveBack', () => {
    it(`turns ${statusWhenPaid} into ${returned}, and can be repeated`, async () => {
      const id = await startAnd('pays');
      expect(await gateway.giveBack(id)).toBe(returned);
      expect(await gateway.giveBack(id)).toBe(returned);
      expect(await statusOf(id)).toBe(returned);
    });

    it('refunds a collected amount', async () => {
      const id = await startAnd('pays');
      await gateway.collect(id);
      expect(await gateway.giveBack(id)).toBe('REFUNDED');
      expect(await statusOf(id)).toBe('REFUNDED');
    });

    it.each([
      ['has not paid', 'PENDING'],
      ['is declined', 'FAILED'],
    ] as const)(
      'when the customer %s, does nothing and reports %s',
      async (action, status) => {
        const id = await startAnd(action);
        expect(await gateway.giveBack(id)).toBe(status);
        expect(await statusOf(id)).toBe(status);
      },
    );
  });

  if (neverAnswers) {
    const { gateway: silent, timeoutMs } = neverAnswers;

    describe('when the gateway never answers', () => {
      it.each([
        ['start', () => silent.start(payment())],
        ['read', () => silent.read(randomUUID())],
        ['collect', () => silent.collect(randomUUID())],
        ['giveBack', () => silent.giveBack(randomUUID())],
      ] as const)(
        '%s fails as unavailable within its timeout',
        async (_name, call) => {
          const startedAt = performance.now();
          await expect(call()).rejects.toThrow(PaymentGatewayUnavailableError);
          expect(performance.now() - startedAt).toBeLessThan(
            timeoutMs + TIMEOUT_MARGIN_MS,
          );
        },
        timeoutMs + 2 * TIMEOUT_MARGIN_MS,
      );
    });
  }
}
