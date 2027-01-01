import type { PaymentStatus } from '../../payments/types/payment-status.type';
import type { BookingRequest } from '../interfaces/booking-request.interface';
import type { BookingTimes } from '../interfaces/booking-times.interface';
import type { Booking } from '../types/booking.type';

/** Any reason why the booking logic refuses a request. */
export abstract class BookingError extends Error {}

/** The requested times break a booking rule. */
export class InvalidBookingTimesError extends BookingError {
  constructor(
    readonly field: keyof BookingTimes,
    message: string,
  ) {
    super(message);
  }
}

export class ResourceNotFoundError extends BookingError {
  constructor(readonly resourceId: string) {
    super('The resource does not exist');
  }
}

/** Another active booking of the resource overlaps the requested time. */
export class TimeTakenError extends BookingError {
  constructor(readonly request: BookingRequest) {
    super('The requested time is already taken');
  }
}

export class IdempotencyKeyReusedError extends BookingError {
  constructor(readonly idempotencyKey: string) {
    super('The idempotency key was already used for a different request');
  }
}

/** Too many requests compete for the resource. The same request can be retried. */
export class BookingBusyError extends BookingError {
  constructor(cause: unknown) {
    super('The resource is busy, try again shortly', { cause });
  }
}

export class BookingNotFoundError extends BookingError {
  constructor(readonly bookingId: string) {
    super('The booking does not exist');
  }
}

/** The hold was not paid in time. */
export class HoldExpiredError extends BookingError {
  constructor(readonly booking: Booking) {
    super('The hold has expired');
  }
}

export class BookingCancelledError extends BookingError {
  constructor(readonly bookingId: string) {
    super('The booking is cancelled');
  }
}

export class BookingStartedError extends BookingError {
  constructor(readonly booking: Booking) {
    super('The booking has already started');
  }
}

/** The status is null when no payment was started. */
export class PaymentNotCompletedError extends BookingError {
  constructor(
    readonly bookingId: string,
    readonly paymentStatus: PaymentStatus | null,
  ) {
    super('The booking is not paid');
  }
}

/** The payment gateway cannot be reached. The same request can be retried. */
export class PaymentUnavailableError extends BookingError {
  constructor(cause: unknown) {
    super('Payments are not available, try again shortly', { cause });
  }
}
