import type { PaymentStatus } from '../types/payment-status.type';

/** Whether the gateway has the customer's money, or has reserved it. */
export function isPaid(status: PaymentStatus): boolean {
  return status === 'RESERVED' || status === 'COLLECTED';
}

/** Whether the payment can still lead to a confirmed booking. */
export function isOpen(status: PaymentStatus): boolean {
  return status === 'PENDING' || isPaid(status);
}
