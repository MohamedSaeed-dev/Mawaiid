/** Any reason why the booking logic refuses a request. */
export abstract class BookingError extends Error {}

/** The requested times break a booking rule. */
export class InvalidBookingTimesError extends BookingError {}

export class ResourceNotFoundError extends BookingError {
  constructor() {
    super('The resource does not exist');
  }
}

/** Another active booking of the resource overlaps the requested time. */
export class TimeTakenError extends BookingError {
  constructor() {
    super('The requested time is already taken');
  }
}

export class IdempotencyKeyReusedError extends BookingError {
  constructor() {
    super('The idempotency key was already used for a different request');
  }
}

/** Too many requests compete for the resource. The same request can be retried. */
export class BookingBusyError extends BookingError {
  constructor(cause: unknown) {
    super('The resource is busy, try again shortly', { cause });
  }
}
