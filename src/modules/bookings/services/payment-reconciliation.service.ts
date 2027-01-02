import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { databaseTime } from '../../../core/database/database-time';
import { PrismaService } from '../../../core/database/services/prisma.service';
import { Secrets } from '../../../core/secrets/secrets';
import {
  PaymentGatewayError,
  PaymentGatewayUnavailableError,
  PaymentRefusedError,
} from '../../payments/errors/payment.errors';
import { isPaid } from '../../payments/rules/payment-rules';
import { PaymentChecksService } from '../../payments/services/payment-checks.service';
import { PaymentsService } from '../../payments/services/payments.service';
import type { Payment } from '../../payments/types/payment.type';
import {
  MAX_CHECKED_PAYMENTS,
  RECONCILIATION_RUN_LIMIT_MS,
} from '../constants/reconciliation.constants';
import { UnpaidOutcome } from '../enums/unpaid-outcome.enum';
import { nextPaymentCheck } from '../rules/payment-check-rules';
import type { Booking } from '../types/booking.type';
import { BookingLifecycleService } from './booking-lifecycle.service';

/**
 * Finishes what a failed gateway call or a silent client left open: collects
 * the money of confirmed bookings, and returns the money of those that ended.
 */
@Injectable()
export class PaymentReconciliationService implements OnModuleDestroy {
  private readonly log = new Logger(PaymentReconciliationService.name);
  private stopping = false;

  constructor(
    private readonly secrets: Secrets,
    private readonly prisma: PrismaService,
    private readonly checks: PaymentChecksService,
    private readonly payments: PaymentsService,
    private readonly lifecycle: BookingLifecycleService,
  ) {}

  /**
   * Checks the payments that are due, longest overdue first. Several instances
   * can run this at the same time, because each claims its own payments.
   *
   * Each payment needs its own gateway call, so they are claimed one at a time:
   * a claim never runs out while it waits behind other payments. A gateway that
   * is unavailable is asked nothing more in the same run.
   */
  async reconcile(): Promise<void> {
    if (!this.secrets.paymentReconciliation) return;
    const deadline = Date.now() + RECONCILIATION_RUN_LIMIT_MS;
    const unavailable: string[] = [];
    for (let checked = 0; checked < MAX_CHECKED_PAYMENTS; checked++) {
      if (this.stopping || Date.now() >= deadline) break;
      const payment = await this.checks.claimNext(unavailable);
      if (!payment) break;
      try {
        await this.check(payment, unavailable);
      } catch (error) {
        // It is due again when the claim runs out.
        this.log.error(`Payment ${payment.id} could not be checked`, error);
      }
    }
  }

  /** The scheduler waits for the current run, so without this it could be long. */
  onModuleDestroy(): void {
    this.stopping = true;
  }

  private async check(claimed: Payment, unavailable: string[]): Promise<void> {
    let needsPerson = false;
    try {
      needsPerson = await this.settle(claimed);
    } catch (error) {
      if (!(error instanceof PaymentGatewayError)) throw error;
      if (error instanceof PaymentGatewayUnavailableError) {
        unavailable.push(claimed.gateway);
        this.log.warn(`Payment ${claimed.id} waits for its gateway`, error);
      } else {
        this.log.error(`Payment ${claimed.id} was refused`, error);
      }
    }

    const [booking, payment, now] = await Promise.all([
      this.findBooking(claimed.bookingId),
      this.findPayment(claimed.id),
      databaseTime(this.prisma.client),
    ]);
    if (payment.status !== claimed.status) {
      this.log.log(`Payment ${payment.id} is now ${payment.status}`);
    }
    // Saves nothing if the booking changed since the claim, here or elsewhere.
    // That change has already set a check of its own, which comes soon.
    await this.checks.scheduleNext(
      claimed,
      nextPaymentCheck(
        booking,
        { status: payment.status, checkAttempts: claimed.checkAttempts },
        now,
        needsPerson,
      ),
    );
  }

  /**
   * Does what is owed. Returns whether the rest needs a person, because trying
   * again soon cannot help.
   */
  private async settle(payment: Payment): Promise<boolean> {
    const answer = await this.payments.askStatus(payment);
    // Read after the gateway, because a request may have changed it meanwhile.
    const booking = await this.findBooking(payment.bookingId);

    if (booking.status === 'CANCELLED' || booking.status === 'EXPIRED') {
      const known =
        answer.kind === 'status'
          ? await this.payments.saveStatus(payment.id, answer.status)
          : payment;
      if (isPaid(known.status)) await this.payments.giveBack(known);
      return false;
    }
    if (answer.kind === 'mismatch') return true;
    if (booking.status === 'CONFIRMED') {
      // Returned outside this application. Saving it would end the checks.
      if (answer.status === 'REFUNDED') return true;
      if (answer.status === 'RELEASED' || answer.status === 'FAILED') {
        // Saved last: a final payment is not checked again, so after a crash in
        // between nothing would end the booking.
        await this.lifecycle.endUnpaid(
          booking,
          payment,
          `the gateway says ${answer.status}`,
        );
        await this.payments.saveStatus(payment.id, answer.status);
        return false;
      }
    }
    const known = await this.payments.saveStatus(payment.id, answer.status);
    return booking.status === 'CONFIRMED' && known.status === 'RESERVED'
      ? this.collect(booking, known)
      : false;
  }

  private async collect(booking: Booking, payment: Payment): Promise<boolean> {
    try {
      await this.payments.collect(payment);
      return false;
    } catch (error) {
      if (!(error instanceof PaymentRefusedError)) throw error;
      const outcome = await this.lifecycle.endUnpaid(
        booking,
        payment,
        error.message,
      );
      if (
        outcome === UnpaidOutcome.Cancelled ||
        outcome === UnpaidOutcome.AlreadyEnded
      ) {
        await this.payments.giveBack(payment);
      }
      return outcome === UnpaidOutcome.Started;
    }
  }

  private async findBooking(id: string): Promise<Booking> {
    const { Booking } = this.prisma.client.orm.public;
    // A payment's booking is never deleted.
    return (await Booking.where({ id }).first())!;
  }

  private async findPayment(id: string): Promise<Payment> {
    return (await this.prisma.client.orm.public.Payment.where({ id }).first())!;
  }
}
