import type { PaymentStatus } from '../types/payment-status.type';

/** What a gateway knows about a payment. */
export interface GatewayPayment {
  status: PaymentStatus;
  amountMinor: number;
  currency: string;
}
