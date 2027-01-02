import { Injectable, Logger } from '@nestjs/common';
import { databaseTime } from '../../../core/database/database-time';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import {
  PaymentGatewayError,
  PaymentGatewayUnavailableError,
  PaymentRefusedError,
} from '../../payments/errors/payment.errors';
import {
  isOpen,
  isPaid,
  wasCollected,
} from '../../payments/rules/payment-rules';
import { PaymentChecksService } from '../../payments/services/payment-checks.service';
import { PaymentsService } from '../../payments/services/payments.service';
import type { Payment } from '../../payments/types/payment.type';
import { BookingEventType } from '../enums/booking-event-type.enum';
import { UnpaidOutcome } from '../enums/unpaid-outcome.enum';
import {
  BookingCancelledError,
  BookingNotFoundError,
  BookingStartedError,
  HoldExpiredError,
  PaymentNotCompletedError,
  PaymentUnavailableError,
} from '../errors/booking.errors';
import type { PaymentResult } from '../interfaces/payment-result.interface';
import { hasEnded } from '../rules/booking-rules';
import { hasLapsed } from '../rules/hold-rules';
import type { Booking } from '../types/booking.type';
import { BookingEventsService } from './booking-events.service';
import { HoldExpiryService } from './hold-expiry.service';
import { ResourceTransactionService } from './resource-transaction.service';

/**
 * Takes a hold to its end: paid and confirmed, cancelled, or expired.
 *
 * Gateways are called before or after the transaction, never inside it. What
 * the transaction saves shows which gateway call is still owed, so repeating a
 * request finishes one that stopped halfway.
 *
 * What a client asks for names its user, and works only on a booking of that
 * user. What the background jobs call names none, because they serve everyone.
 */
@Injectable()
export class BookingLifecycleService {
  private readonly log = new Logger(BookingLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: ResourceTransactionService,
    private readonly events: BookingEventsService,
    private readonly holdExpiry: HoldExpiryService,
    private readonly payments: PaymentsService,
    private readonly paymentChecks: PaymentChecksService,
  ) {}

  /** Starts a payment for a hold, or returns the one that is already open. */
  async startPayment(
    bookingId: string,
    userId: string,
  ): Promise<PaymentResult> {
    const { resourceId } = await this.find(bookingId, userId);
    // The customer may have been declined since, and then needs a new payment.
    const known = await this.readLatestPayment(bookingId);

    const { booking, payment, created } = await this.transactions.run(
      resourceId,
      async (tx) => {
        const { booking, now } = await this.reload(tx, bookingId);
        if (known) await this.savePayment(tx, known);
        const latest = await this.payments.findLatest(bookingId, tx.orm);
        await this.checkIfEnded(tx, booking, latest, now);
        if (booking.status !== 'PENDING' || (latest && isOpen(latest.status))) {
          return { booking, payment: latest, created: false };
        }
        return {
          booking,
          payment: await this.createPayment(tx, booking, now),
          created: true,
        };
      },
    );

    this.assertNotEnded(booking);
    const started = await this.askGateway(() => this.payments.start(payment!));
    if (started.status === 'FAILED') {
      throw new PaymentNotCompletedError(bookingId, started.status);
    }
    return { payment: started, created };
  }

  /** Confirms a hold that the customer has paid for, then collects the money. */
  async confirm(bookingId: string, userId: string): Promise<Booking> {
    const found = await this.find(bookingId, userId);
    const known = await this.readLatestPayment(bookingId);
    const { booking, payment } = await this.confirmIfPaid(found, known);

    if (booking.status === 'PENDING') {
      throw new PaymentNotCompletedError(bookingId, payment?.status ?? null);
    }
    if (booking.status !== 'CONFIRMED' && payment) {
      await this.giveBack(payment);
    }
    this.assertNotEnded(booking);
    if (payment) await this.collect(booking, payment);
    return booking;
  }

  /**
   * Saves the status that the gateway reported, and confirms the booking if it is
   * still a valid hold and the payment is paid. Returns both as they are then.
   *
   * It moves no money. The caller does, because that asks the gateway.
   */
  async confirmIfPaid(
    { id, resourceId }: Booking,
    known: Payment | null,
  ): Promise<{ booking: Booking; payment: Payment | null }> {
    return this.transactions.run(resourceId, async (tx) => {
      const { booking, now } = await this.reload(tx, id);
      const payment = known && (await this.savePayment(tx, known));
      await this.checkIfEnded(tx, booking, payment, now);
      if (booking.status !== 'PENDING' || !payment || !isPaid(payment.status)) {
        return { booking, payment };
      }
      const confirmed = await this.changeStatus(tx, booking, 'CONFIRMED', now);
      return { booking: confirmed, payment };
    });
  }

  /** Cancels a hold or a confirmed booking, and returns the money. */
  async cancel(bookingId: string, userId: string): Promise<Booking> {
    const { resourceId } = await this.find(bookingId, userId);

    const { booking, payment } = await this.transactions.run(
      resourceId,
      async (tx) => {
        const { booking, now } = await this.reload(tx, bookingId);
        const payment = await this.payments.findLatest(bookingId, tx.orm);
        await this.checkIfEnded(tx, booking, payment, now);
        if (booking.status === 'CONFIRMED' && booking.startsAt <= now) {
          throw new BookingStartedError(booking);
        }
        if (booking.status !== 'PENDING' && booking.status !== 'CONFIRMED') {
          return { booking, payment };
        }
        const cancelled = await this.changeStatus(
          tx,
          booking,
          'CANCELLED',
          now,
        );
        return { booking: cancelled, payment };
      },
    );

    if (payment) await this.giveBack(payment);
    if (booking.status === 'EXPIRED') throw new HoldExpiredError(booking);
    return booking;
  }

  /**
   * Ends a confirmed booking whose money can never be collected. One that has
   * started stays, because it can no longer be cancelled, and an alert is logged.
   *
   * It returns no money. The caller does, because that asks the gateway.
   */
  async endUnpaid(
    { id, resourceId }: Booking,
    payment: Payment,
    reason: string,
  ): Promise<UnpaidOutcome> {
    const outcome = await this.transactions.run(resourceId, async (tx) => {
      const { booking, now } = await this.reload(tx, id);
      // Cancelling returns the money, which also makes collecting fail.
      if (booking.status !== 'CONFIRMED') return UnpaidOutcome.AlreadyEnded;
      const latest = await this.payments.findLatest(id, tx.orm);
      if (latest?.id !== payment.id || wasCollected(latest.status)) {
        return UnpaidOutcome.Paid;
      }
      if (booking.startsAt <= now) return UnpaidOutcome.Started;
      await this.changeStatus(tx, booking, 'CANCELLED', now);
      return UnpaidOutcome.Cancelled;
    });
    const problem = `Payment ${payment.id} of booking ${id} can never be collected: ${reason}`;
    if (outcome === UnpaidOutcome.Cancelled) {
      this.log.error(`${problem}. The booking was cancelled`);
    }
    if (outcome === UnpaidOutcome.Started) {
      this.log.error(`${problem}. The booking has started, so it stays`);
    }
    return outcome;
  }

  /** Refuses the confirmation if the booking ends because of its money. */
  private async collect(booking: Booking, payment: Payment): Promise<void> {
    try {
      await this.payments.collect(payment);
    } catch (error) {
      if (error instanceof PaymentGatewayUnavailableError) {
        // The booking is safe. The reconciliation job collects the money.
        this.log.warn(`Payment ${payment.id} is not collected yet`, error);
        return;
      }
      if (!(error instanceof PaymentRefusedError)) throw error;
      const outcome = await this.endUnpaid(booking, payment, error.message);
      if (outcome === UnpaidOutcome.Cancelled) {
        const { status } = await this.giveBack(payment);
        throw new PaymentNotCompletedError(booking.id, status);
      }
      if (outcome === UnpaidOutcome.AlreadyEnded) {
        await this.giveBack(payment);
        throw new BookingCancelledError(booking.id);
      }
    }
  }

  /** The request still succeeds if this fails. The reconciliation job repeats it. */
  private async giveBack(payment: Payment): Promise<Payment> {
    try {
      return await this.payments.giveBack(payment);
    } catch (error) {
      if (!(error instanceof PaymentGatewayError)) throw error;
      this.log.error(`Payment ${payment.id} could not be given back`, error);
      return payment;
    }
  }

  /**
   * Comes before the gateway is asked and the resource is locked, so a request
   * for the booking of someone else never reaches either.
   */
  private async find(id: string, userId: string): Promise<Booking> {
    const booking = await this.prisma.client.orm.public.Booking.where({
      id,
      userId,
    }).first();
    if (!booking) throw new BookingNotFoundError(id);
    return booking;
  }

  /**
   * Reads the booking again once the resource is locked, because it may have
   * changed during the wait. A hold that has lapsed becomes EXPIRED, so a
   * PENDING booking from here is always a valid hold.
   */
  private async reload(
    tx: PrismaTransaction,
    id: string,
  ): Promise<{ booking: Booking; now: Date }> {
    const booking = await tx.orm.public.Booking.where({ id }).first();
    if (!booking) throw new BookingNotFoundError(id);
    const now = await databaseTime(tx);
    if (!hasLapsed(booking, now)) return { booking, now };
    const [expired] = await this.holdExpiry.expire(tx, [id], now);
    return { booking: expired!, now };
  }

  /**
   * Also has the payment checked soon, so that a gateway call that fails after
   * this is found even if the client never repeats its request.
   */
  private async changeStatus(
    tx: PrismaTransaction,
    { id }: Booking,
    status: 'CONFIRMED' | 'CANCELLED',
    now: Date,
  ): Promise<Booking> {
    const [changed] = await tx.orm.public.Booking.where({ id }).updateAll({
      status,
      // A confirmed booking no longer expires.
      ...(status === 'CONFIRMED' && { expiresAt: null }),
    });
    const eventTypes = {
      CONFIRMED: BookingEventType.Confirmed,
      CANCELLED: BookingEventType.Cancelled,
    };
    await this.events.record(tx, eventTypes[status], [changed!]);
    await this.paymentChecks.checkSoon([id], now, tx.orm);
    return changed!;
  }

  /**
   * A request can find money on a booking that ended long ago, when its payment
   * is no longer checked. Returning it can fail, so it is checked soon again.
   */
  private async checkIfEnded(
    tx: PrismaTransaction,
    booking: Booking,
    payment: Payment | null,
    now: Date,
  ): Promise<void> {
    if (hasEnded(booking) && payment && isOpen(payment.status)) {
      await this.paymentChecks.checkSoon([booking.id], now, tx.orm);
    }
  }

  private async createPayment(
    tx: PrismaTransaction,
    { id, resourceId }: Booking,
    now: Date,
  ): Promise<Payment> {
    const resource = await tx.orm.public.Resource.where({
      id: resourceId,
    }).first();
    const { priceMinor, currency } = resource!;
    return this.payments.create(
      { bookingId: id, amountMinor: priceMinor, currency },
      now,
      tx.orm,
    );
  }

  /** The latest payment, with the status that its gateway reports. */
  private async readLatestPayment(bookingId: string): Promise<Payment | null> {
    const payment = await this.payments.findLatest(bookingId);
    if (!payment) return null;
    const status = await this.askGateway(() =>
      this.payments.readStatus(payment),
    );
    return { ...payment, status };
  }

  private async savePayment(
    tx: PrismaTransaction,
    { id, status }: Payment,
  ): Promise<Payment> {
    return this.payments.saveStatus(id, status, tx.orm);
  }

  /** For calls made before anything has changed, so the client can retry. */
  private async askGateway<Result>(
    call: () => Promise<Result>,
  ): Promise<Result> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof PaymentGatewayUnavailableError) {
        throw new PaymentUnavailableError(error);
      }
      throw error;
    }
  }

  private assertNotEnded(booking: Booking): void {
    if (booking.status === 'EXPIRED') throw new HoldExpiredError(booking);
    if (booking.status === 'CANCELLED') {
      throw new BookingCancelledError(booking.id);
    }
  }
}
