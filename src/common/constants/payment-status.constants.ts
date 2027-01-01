/** Every state a payment can be in, as the API shows it. */
export const PAYMENT_STATUSES = [
  'PENDING',
  'RESERVED',
  'COLLECTED',
  'RELEASED',
  'REFUNDED',
  'FAILED',
] as const;
