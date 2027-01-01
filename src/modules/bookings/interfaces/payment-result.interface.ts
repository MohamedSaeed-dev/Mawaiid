import type { Payment } from '../../payments/types/payment.type';

export interface PaymentResult {
  payment: Payment;
  /** False when the booking already had an open payment. */
  created: boolean;
}
