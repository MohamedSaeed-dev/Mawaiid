import {
  FIRST_CHECK_DELAY_MS,
  OPEN_STATUSES,
  REPLACEABLE_STATUSES,
} from '../constants/payment.constants';
import type { PaymentStatus } from '../types/payment-status.type';

/** Whether the gateway has the customer's money, or has reserved it. */
export function isPaid(status: PaymentStatus): boolean {
  return status === 'RESERVED' || status === 'COLLECTED';
}

/** Whether the payment can still lead to a confirmed booking. */
export function isOpen(status: PaymentStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

/** Whether a gateway can report this status for a payment saved with the other. */
export function canFollow(next: PaymentStatus, saved: PaymentStatus): boolean {
  return next === saved || REPLACEABLE_STATUSES[next].includes(saved);
}

/** When to check a payment that was just created, or whose booking changed. */
export function firstCheckAt(now: Date): Date {
  return new Date(now.getTime() + FIRST_CHECK_DELAY_MS);
}

/** Whether the customer was charged, even if the money was returned later. */
export function wasCollected(status: PaymentStatus): boolean {
  return status === 'COLLECTED' || status === 'REFUNDED';
}
