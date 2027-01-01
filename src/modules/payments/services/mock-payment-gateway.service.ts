import { Injectable } from '@nestjs/common';
import { PaymentRefusedError } from '../errors/payment.errors';
import type { GatewayPayment } from '../interfaces/gateway-payment.interface';
import type { PaymentGateway } from '../interfaces/payment-gateway.interface';
import type { PaymentToStart } from '../interfaces/payment-to-start.interface';
import type { PaymentStatus } from '../types/payment-status.type';

/**
 * A gateway that moves no money. Every payment is reserved as soon as it
 * starts, as if the customer had paid at once. It keeps its payments in memory,
 * so it forgets them when the application stops.
 */
@Injectable()
export class MockPaymentGateway implements PaymentGateway {
  readonly name = 'mock';

  private readonly payments = new Map<string, GatewayPayment>();

  async start({
    paymentId,
    amountMinor,
    currency,
  }: PaymentToStart): Promise<string> {
    const id = `mock_${paymentId}`;
    const existing = this.payments.get(id);
    if (!existing) {
      this.payments.set(id, { status: 'RESERVED', amountMinor, currency });
    } else if (
      existing.amountMinor !== amountMinor ||
      existing.currency !== currency
    ) {
      throw new PaymentRefusedError('The payment started with another amount');
    }
    return id;
  }

  async read(gatewayPaymentId: string): Promise<GatewayPayment> {
    return { ...this.find(gatewayPaymentId) };
  }

  async collect(gatewayPaymentId: string): Promise<void> {
    const payment = this.find(gatewayPaymentId);
    if (payment.status === 'COLLECTED') return;
    if (payment.status !== 'RESERVED') {
      throw new PaymentRefusedError(
        `A payment that is ${payment.status} cannot be collected`,
      );
    }
    payment.status = 'COLLECTED';
  }

  async giveBack(gatewayPaymentId: string): Promise<PaymentStatus> {
    const payment = this.find(gatewayPaymentId);
    if (payment.status === 'RESERVED') {
      payment.status = 'RELEASED';
    } else if (payment.status === 'COLLECTED') {
      payment.status = 'REFUNDED';
    }
    return payment.status;
  }

  /** Lets a test choose what the customer did. No endpoint can reach it. */
  simulate(gatewayPaymentId: string, status: PaymentStatus): void {
    this.find(gatewayPaymentId).status = status;
  }

  private find(gatewayPaymentId: string): GatewayPayment {
    const payment = this.payments.get(gatewayPaymentId);
    if (!payment) throw new PaymentRefusedError('The payment does not exist');
    return payment;
  }
}
