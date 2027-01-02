import { PaymentMismatch } from '../../payments/enums/payment-mismatch.enum';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** How many payments one run of the reconciliation job checks. */
export const MAX_CHECKED_PAYMENTS = 100;

/** After this long, a run checks no other payment and leaves it to the next. */
export const RECONCILIATION_RUN_LIMIT_MS = 50_000;

/** How often the payment of a hold is checked. Waiting longer could lose it. */
export const HOLD_CHECK_DELAY_MS = MINUTE_MS;

/** How long money that is owed waits after a failure, at first and at most. */
export const MIN_OWED_DELAY_MS = MINUTE_MS;
export const MAX_OWED_DELAY_MS = HOUR_MS;

/** How often a payment is checked that only a person can settle. */
export const DAILY_CHECK_DELAY_MS = DAY_MS;

/**
 * A customer can still pay after the booking has ended. That is checked every
 * hour at first, then once a day, and then no more.
 */
export const LATE_PAYMENT_HOURLY_MS = DAY_MS;
export const LATE_PAYMENT_HOURLY_DELAY_MS = HOUR_MS;
export const LATE_PAYMENT_LIMIT_MS = 7 * DAY_MS;

/** What an alert says about an answer that cannot be right. */
export const MISMATCH_REASONS: Readonly<Record<PaymentMismatch, string>> = {
  [PaymentMismatch.UnknownPayment]: 'the gateway does not know it',
  [PaymentMismatch.OtherAmount]: 'the gateway has another amount or currency',
  [PaymentMismatch.OtherStatus]: 'the gateway contradicts its saved status',
};

/** What an alert says when a confirmed booking no longer has its money. */
export const REFUNDED_OUTSIDE =
  'its money was returned outside this application, and the booking stays';
