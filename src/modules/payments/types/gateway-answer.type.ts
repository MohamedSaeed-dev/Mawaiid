import type { PaymentMismatch } from '../enums/payment-mismatch.enum';
import type { PaymentStatus } from './payment-status.type';

/** What asking a gateway about a saved payment gives. */
export type GatewayAnswer =
  /** The same as the saved status, or one that may replace it. */
  | { kind: 'status'; status: PaymentStatus }
  | { kind: 'mismatch'; reason: PaymentMismatch };
