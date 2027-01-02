/** Tells clients what went wrong. The message next to it is for people. */
export enum ErrorCode {
  InvalidRequest = 'INVALID_REQUEST',
  /** The token is missing, unknown or no longer valid. */
  SignInRequired = 'SIGN_IN_REQUIRED',
  /** One code for a wrong email and a wrong password, so neither is revealed. */
  SignInFailed = 'SIGN_IN_FAILED',
  NotAllowed = 'NOT_ALLOWED',
  NotFound = 'NOT_FOUND',
  TimeTaken = 'TIME_TAKEN',
  HoldExpired = 'HOLD_EXPIRED',
  BookingCancelled = 'BOOKING_CANCELLED',
  BookingStarted = 'BOOKING_STARTED',
  PaymentNotCompleted = 'PAYMENT_NOT_COMPLETED',
  EmailTaken = 'EMAIL_TAKEN',
  IdempotencyKeyReused = 'IDEMPOTENCY_KEY_REUSED',
  InternalError = 'INTERNAL_ERROR',
  Busy = 'BUSY',
  /** Any other refusal, such as a body that is too large. */
  RequestRefused = 'REQUEST_REFUSED',
}
