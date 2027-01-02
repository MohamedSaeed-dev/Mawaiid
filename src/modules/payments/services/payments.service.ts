import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { PrismaOrm } from '../../../core/database/types/prisma-orm.type';
import { REPLACEABLE_STATUSES } from '../constants/payment.constants';
import {
  PaymentGatewayError,
  PaymentRefusedError,
} from '../errors/payment.errors';
import { PaymentMismatch } from '../enums/payment-mismatch.enum';
import type { PaymentRequest } from '../interfaces/payment-request.interface';
import {
  canFollow,
  firstCheckAt,
  isOpen,
  isPaid,
} from '../rules/payment-rules';
import type { GatewayAnswer } from '../types/gateway-answer.type';
import type { PaymentStatus } from '../types/payment-status.type';
import type { Payment } from '../types/payment.type';
import { PaymentGatewaysService } from './payment-gateways.service';

/**
 * Keeps the saved payments in step with their gateways.
 *
 * Methods that take an orm only use the database, so they can run inside a
 * transaction. The others call a gateway and must never run inside one.
 */
@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateways: PaymentGatewaysService,
  ) {}

  /** A booking gets a new payment only after the one before it has failed. */
  async findLatest(
    bookingId: string,
    orm: PrismaOrm = this.prisma.client.orm,
  ): Promise<Payment | null> {
    return orm.public.Payment.where({ bookingId })
      .orderBy((payment) => payment.id.desc())
      .first();
  }

  /** Saves a payment that has not started at the gateway yet. */
  async create(
    request: PaymentRequest,
    now: Date,
    orm: PrismaOrm,
  ): Promise<Payment> {
    return orm.public.Payment.create({
      ...request,
      gateway: this.gateways.current.name,
      nextCheckAt: firstCheckAt(now),
    });
  }

  /**
   * Saves the status, unless the saved one is further along. Returns the
   * payment as it is saved afterwards.
   */
  async saveStatus(
    id: string,
    status: PaymentStatus,
    orm: PrismaOrm = this.prisma.client.orm,
  ): Promise<Payment> {
    const [changed] = await orm.public.Payment.where({ id })
      .where((payment) => payment.status.in(REPLACEABLE_STATUSES[status]))
      .updateAll({ status });
    return changed ?? (await orm.public.Payment.where({ id }).first())!;
  }

  /** Does nothing for a payment that has already started at its gateway. */
  async start(payment: Payment): Promise<Payment> {
    if (payment.gatewayPaymentId) return payment;
    const { id, amountMinor, currency } = payment;
    try {
      const gatewayPaymentId = await this.gateways
        .named(payment.gateway)
        .start({ paymentId: id, amountMinor, currency });
      const [started] = await this.prisma.client.orm.public.Payment.where({
        id,
      }).updateAll({ gatewayPaymentId });
      return started!;
    } catch (error) {
      if (!(error instanceof PaymentRefusedError)) throw error;
      this.log.error(error);
      return this.saveStatus(id, 'FAILED');
    }
  }

  /** Asks the gateway whether the customer has paid. Saves nothing. */
  async readStatus(payment: Payment): Promise<PaymentStatus> {
    const { gatewayPaymentId, status } = payment;
    if (status !== 'PENDING' || !gatewayPaymentId) return status;

    const gateway = this.gateways.named(payment.gateway);
    try {
      const found = await gateway.read(gatewayPaymentId);
      if (
        !isPaid(found.status) ||
        (found.amountMinor === payment.amountMinor &&
          found.currency === payment.currency)
      ) {
        return found.status;
      }
      this.log.error(`Payment ${payment.id} was paid with another amount`);
      return await gateway.giveBack(gatewayPaymentId);
    } catch (error) {
      if (!(error instanceof PaymentRefusedError)) throw error;
      this.log.error(error);
      return 'FAILED';
    }
  }

  /**
   * Asks the gateway about any payment that started there, also one that is
   * paid already. Saves nothing.
   *
   * A paid payment that the gateway does not recognise never reads as FAILED,
   * which is final and would hide the customer's money.
   */
  async askStatus(payment: Payment): Promise<GatewayAnswer> {
    const { gatewayPaymentId, status } = payment;
    if (status === 'PENDING' || !gatewayPaymentId) {
      return { kind: 'status', status: await this.readStatus(payment) };
    }
    try {
      const found = await this.gateways
        .named(payment.gateway)
        .read(gatewayPaymentId);
      if (
        found.amountMinor !== payment.amountMinor ||
        found.currency !== payment.currency
      ) {
        return { kind: 'mismatch', reason: PaymentMismatch.OtherAmount };
      }
      return canFollow(found.status, status)
        ? { kind: 'status', status: found.status }
        : { kind: 'mismatch', reason: PaymentMismatch.OtherStatus };
    } catch (error) {
      if (!(error instanceof PaymentRefusedError)) throw error;
      return { kind: 'mismatch', reason: PaymentMismatch.UnknownPayment };
    }
  }

  /** Charges a reserved amount. */
  async collect(payment: Payment): Promise<Payment> {
    if (payment.status !== 'RESERVED') return payment;
    await this.gateways
      .named(payment.gateway)
      .collect(payment.gatewayPaymentId!);
    return this.saveStatus(payment.id, 'COLLECTED');
  }

  /**
   * Returns the customer's money, if there is any. If the gateway fails, the
   * payment stays as it is, so that calling this again finishes the work.
   */
  async giveBack(payment: Payment): Promise<Payment> {
    if (!payment.gatewayPaymentId || !isOpen(payment.status)) return payment;
    try {
      const status = await this.gateways
        .named(payment.gateway)
        .giveBack(payment.gatewayPaymentId);
      return await this.saveStatus(payment.id, status);
    } catch (error) {
      if (!(error instanceof PaymentGatewayError)) throw error;
      this.log.error(`Payment ${payment.id} could not be given back`, error);
      return payment;
    }
  }
}
