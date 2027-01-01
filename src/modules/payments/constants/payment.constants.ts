import type { PaymentStatus } from '../types/payment-status.type';

/**
 * The saved statuses that each new status may replace. RELEASED, REFUNDED and
 * FAILED are final, so a late "collected" never hides a refund.
 */
export const REPLACEABLE_STATUSES: Readonly<
  Record<PaymentStatus, readonly PaymentStatus[]>
> = {
  PENDING: [],
  RESERVED: ['PENDING'],
  // A gateway that cannot reserve goes from PENDING to COLLECTED.
  COLLECTED: ['PENDING', 'RESERVED'],
  RELEASED: ['PENDING', 'RESERVED'],
  REFUNDED: ['PENDING', 'RESERVED', 'COLLECTED'],
  FAILED: ['PENDING', 'RESERVED'],
};
