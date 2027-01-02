import { REPLACEABLE_STATUSES } from '../../payments/constants/payment.constants';
import type { GatewayPayment } from '../../payments/interfaces/gateway-payment.interface';
import { isPaid } from '../../payments/rules/payment-rules';
import { DAILY_CHECK_MS } from '../constants/booking.constants';
import { PaymentMismatch } from '../enums/payment-mismatch.enum';
import type { Booking } from '../types/booking.type';

/**
 * Compares a paid payment with its gateway's answer, which is null when the
 * gateway does not know the payment. Returns null when nothing is wrong.
 *
 * The payment must be as it was before the gateway was asked. A client can
 * change it during the call, and the answer then only looks wrong.
 */
export function findMismatch(
  payment: GatewayPayment,
  answer: GatewayPayment | null,
  bookingStatus: Booking['status'],
): PaymentMismatch | null {
  // Unpaid until now, so the answer is news and not a contradiction.
  if (!isPaid(payment.status)) return null;
  if (!answer) return PaymentMismatch.Unknown;
  if (
    isPaid(answer.status) &&
    (answer.amountMinor !== payment.amountMinor ||
      answer.currency !== payment.currency)
  ) {
    return PaymentMismatch.OtherAmount;
  }
  if (answer.status === 'REFUNDED' && bookingStatus === 'CONFIRMED') {
    return PaymentMismatch.RefundedOutside;
  }
  if (
    answer.status !== payment.status &&
    !REPLACEABLE_STATUSES[answer.status].includes(payment.status)
  ) {
    return PaymentMismatch.ContradictsSaved;
  }
  return null;
}

/** When to check a collected payment again: daily, until its booking starts. */
export function nextDailyCheck(
  now: Date,
  { startsAt }: Pick<Booking, 'startsAt'>,
): Date | null {
  const next = new Date(now.getTime() + DAILY_CHECK_MS);
  return next < startsAt ? next : null;
}
