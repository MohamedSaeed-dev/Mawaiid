import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { databaseTime } from '../../../core/database/database-time';
import { PrismaService } from '../../../core/database/services/prisma.service';
import { Secrets } from '../../../core/secrets/secrets';
import type { PaymentMismatch } from '../../payments/enums/payment-mismatch.enum';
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
  MISMATCH_REASONS,
  RECONCILIATION_RUN_LIMIT_MS,
  REFUNDED_OUTSIDE,
} from '../constants/reconciliation.constants';
import { UnpaidOutcome } from '../enums/unpaid-outcome.enum';
import { BookingBusyError } from '../errors/booking.errors';
import { hasEnded } from '../rules/booking-rules';
import { nextPaymentCheck } from '../rules/payment-check-rules';
import type { Booking } from '../types/booking.type';
import { BookingLifecycleService } from './booking-lifecycle.service';

/**
 * Finishes what a failed gateway call or a silent client left open: confirms
 * paid holds, collects the money of confirmed bookings, and returns the money of
 * those that ended. What it cannot fix, it logs as an alert for a person.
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
      if (error instanceof BookingBusyError) {
        this.log.warn(`Payment ${claimed.id} waits for a busy resource`);
      } else if (!(error instanceof PaymentGatewayError)) {
        throw error;
      } else if (error instanceof PaymentGatewayUnavailableError) {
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

    if (answer.kind === 'mismatch') {
      return this.settleMismatch(booking, payment, answer.reason);
    }
    if (booking.status === 'CONFIRMED') {
      if (answer.status === 'REFUNDED') {
        // Saved only once it is logged: a final payment is not checked again, so
        // otherwise nobody might hear of it. If not now, the next check does it.
        if (await this.alert(booking, payment, REFUNDED_OUTSIDE)) {
          await this.payments.saveStatus(payment.id, answer.status);
        }
        return false;
      }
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
    if (booking.status === 'PENDING' && isPaid(answer.status)) {
      const result = await this.lifecycle.confirmIfPaid(booking, {
        ...payment,
        status: answer.status,
      });
      return this.moveMoney(result.booking, result.payment!);
    }
    return this.moveMoney(
      booking,
      await this.payments.saveStatus(payment.id, answer.status),
    );
  }

  /** Collects or returns the money of a paid payment, as its booking needs. */
  private async moveMoney(
    booking: Booking,
    payment: Payment,
  ): Promise<boolean> {
    if (hasEnded(booking)) {
      if (isPaid(payment.status)) await this.payments.giveBack(payment);
      return false;
    }
    return booking.status === 'CONFIRMED' && payment.status === 'RESERVED'
      ? this.collect(booking, payment)
      : false;
  }

  /**
   * Logs the mismatch and saves nothing, because the gateway's answer cannot be
   * trusted. Only the money of a booking that has ended is still returned.
   */
  private async settleMismatch(
    booking: Booking,
    payment: Payment,
    mismatch: PaymentMismatch,
  ): Promise<boolean> {
    const stands = await this.alert(
      booking,
      payment,
      MISMATCH_REASONS[mismatch],
    );
    if (stands && hasEnded(booking)) {
      try {
        await this.payments.giveBack(payment);
      } catch (error) {
        // Refused for good, which the alert already asks a person to settle.
        if (!(error instanceof PaymentRefusedError)) throw error;
      }
    }
    return stands;
  }

  /**
   * Logs that a person has to look at a payment, unless it changed while the
   * gateway was asked. The answer is then out of date. Returns whether it logged.
   */
  private async alert(
    booking: Booking,
    claimed: Payment,
    reason: string,
  ): Promise<boolean> {
    const { status } = await this.findPayment(claimed.id);
    if (status !== claimed.status) return false;
    this.log.error(
      `Payment ${claimed.id} of booking ${booking.id} needs a person: ${reason}`,
    );
    return true;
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
