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

/** The statuses that can still change. The index for due payments has them too. */
export const OPEN_STATUSES: readonly PaymentStatus[] = [
  'PENDING',
  'RESERVED',
  'COLLECTED',
];

/**
 * How long after a payment is created, or its booking changes, it is checked.
 * The request that did it is usually finished by then.
 */
export const FIRST_CHECK_DELAY_MS = 60 * 1000;

/**
 * How long a claim keeps a payment from other instances. If the one that
 * claimed it stops, the payment is checked again after this time.
 */
export const CLAIM_LIMIT_MS = 5 * 60 * 1000;
