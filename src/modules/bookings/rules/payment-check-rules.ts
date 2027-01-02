import { growingDelay } from '../../../common/rules/growing-delay';
import { isOpen, isPaid } from '../../payments/rules/payment-rules';
import type { Payment } from '../../payments/types/payment.type';
import {
  DAILY_CHECK_DELAY_MS,
  HOLD_CHECK_DELAY_MS,
  LATE_PAYMENT_HOURLY_DELAY_MS,
  LATE_PAYMENT_HOURLY_MS,
  LATE_PAYMENT_LIMIT_MS,
  MAX_OWED_DELAY_MS,
  MIN_OWED_DELAY_MS,
} from '../constants/reconciliation.constants';
import type { NextCheck } from '../../payments/interfaces/next-check.interface';
import type { Booking } from '../types/booking.type';

/**
 * When to check a payment again, from how it and its booking are after a check.
 * Money that is still owed then could not be moved, so it waits longer each
 * time, but it is never given up.
 */
export function nextPaymentCheck(
  booking: Pick<Booking, 'status' | 'startsAt' | 'updatedAt'>,
  payment: Pick<Payment, 'status' | 'checkAttempts'>,
  now: Date,
  /** Whether trying again soon cannot help. */
  needsPerson = false,
): NextCheck {
  if (!isOpen(payment.status)) return after(null);
  // The alert repeats as often as this.
  if (needsPerson) return after(DAILY_CHECK_DELAY_MS);
  if (booking.status === 'PENDING') return after(HOLD_CHECK_DELAY_MS);
  if (booking.status === 'CONFIRMED') {
    if (payment.status === 'RESERVED') return retry(payment);
    const isDone = payment.status === 'COLLECTED' && booking.startsAt <= now;
    return after(isDone ? null : DAILY_CHECK_DELAY_MS);
  }
  if (isPaid(payment.status)) return retry(payment);
  // A booking that has ended never changes again, so this is when it ended.
  return after(latePaymentDelayMs(now.getTime() - booking.updatedAt.getTime()));
}

function after(delayMs: number | null): NextCheck {
  return { delayMs, attempts: 0 };
}

function retry({ checkAttempts }: Pick<Payment, 'checkAttempts'>): NextCheck {
  const attempts = checkAttempts + 1;
  return {
    delayMs: growingDelay(attempts, MIN_OWED_DELAY_MS, MAX_OWED_DELAY_MS),
    attempts,
  };
}

function latePaymentDelayMs(endedForMs: number): number | null {
  if (endedForMs >= LATE_PAYMENT_LIMIT_MS) return null;
  return endedForMs < LATE_PAYMENT_HOURLY_MS
    ? LATE_PAYMENT_HOURLY_DELAY_MS
    : DAILY_CHECK_DELAY_MS;
}
