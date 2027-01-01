/** Tells clients what went wrong. The message next to it is for people. */
export enum ErrorCode {
  InvalidRequest = 'INVALID_REQUEST',
  NotFound = 'NOT_FOUND',
  TimeTaken = 'TIME_TAKEN',
  HoldExpired = 'HOLD_EXPIRED',
  BookingCancelled = 'BOOKING_CANCELLED',
  BookingStarted = 'BOOKING_STARTED',
  PaymentNotCompleted = 'PAYMENT_NOT_COMPLETED',
  IdempotencyKeyReused = 'IDEMPOTENCY_KEY_REUSED',
  InternalError = 'INTERNAL_ERROR',
  Busy = 'BUSY',
  /** Any other refusal, such as a body that is too large. */
  RequestRefused = 'REQUEST_REFUSED',
}
