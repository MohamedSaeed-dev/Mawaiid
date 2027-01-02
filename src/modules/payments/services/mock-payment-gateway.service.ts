import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/services/prisma.service';
import { PaymentRefusedError } from '../errors/payment.errors';
import type { GatewayPayment } from '../interfaces/gateway-payment.interface';
import type { PaymentGateway } from '../interfaces/payment-gateway.interface';
import type { PaymentToStart } from '../interfaces/payment-to-start.interface';
import type { PaymentStatus } from '../types/payment-status.type';

/**
 * A gateway that moves no money. Every payment is reserved as soon as it
 * starts, as if the customer had paid at once.
 *
 * Like a real gateway, it remembers its payments after the application stops,
 * and every instance of the application sees the same ones. They are in a
 * table of their own, which nothing else reads.
 */
@Injectable()
export class MockPaymentGateway implements PaymentGateway {
  readonly name = 'mock';

  constructor(private readonly prisma: PrismaService) {}

  async start({
    paymentId,
    amountMinor,
    currency,
  }: PaymentToStart): Promise<string> {
    const id = `mock_${paymentId}`;
    await this.payments.createAndCount(
      [{ id, status: 'RESERVED', amountMinor, currency }],
      { onConflict: 'skip', conflictOn: ['id'] },
    );
    const saved = await this.find(id);
    if (saved.amountMinor !== amountMinor || saved.currency !== currency) {
      throw new PaymentRefusedError('The payment started with another amount');
    }
    return id;
  }

  async read(gatewayPaymentId: string): Promise<GatewayPayment> {
    return this.find(gatewayPaymentId);
  }

  async collect(gatewayPaymentId: string): Promise<void> {
    if (await this.change(gatewayPaymentId, 'RESERVED', 'COLLECTED')) return;
    const { status } = await this.find(gatewayPaymentId);
    if (status !== 'COLLECTED') {
      throw new PaymentRefusedError(
        `A payment that is ${status} cannot be collected`,
      );
    }
  }

  async giveBack(gatewayPaymentId: string): Promise<PaymentStatus> {
    // In this order, a payment that is collected in between is still refunded.
    if (await this.change(gatewayPaymentId, 'RESERVED', 'RELEASED')) {
      return 'RELEASED';
    }
    if (await this.change(gatewayPaymentId, 'COLLECTED', 'REFUNDED')) {
      return 'REFUNDED';
    }
    return (await this.find(gatewayPaymentId)).status;
  }

  /** Lets a test choose what the customer did. No endpoint can reach it. */
  async simulate(
    gatewayPaymentId: string,
    status: PaymentStatus,
  ): Promise<void> {
    await this.payments
      .where({ id: gatewayPaymentId })
      .updateAndCount({ status });
  }

  private get payments() {
    return this.prisma.client.orm.public.MockPayment;
  }

  /**
   * Changes the status only if it is still the expected one, so simultaneous
   * calls cannot both succeed. Returns whether it changed.
   */
  private async change(
    id: string,
    from: PaymentStatus,
    to: PaymentStatus,
  ): Promise<boolean> {
    const changed = await this.payments
      .where({ id, status: from })
      .updateAndCount({ status: to });
    return changed > 0;
  }

  private async find(id: string): Promise<GatewayPayment> {
    const payment = await this.payments
      .where({ id })
      .select('status', 'amountMinor', 'currency')
      .first();
    if (!payment) throw new PaymentRefusedError('The payment does not exist');
    return payment;
  }
}
