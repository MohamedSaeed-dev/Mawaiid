import { InvalidBookingTimesError } from '../errors/booking.errors';
import { MAX_BOOKING_HOURS } from '../constants/booking.constants';
import type { BookingRequest } from '../interfaces/booking-request.interface';
import type { BookingTimes } from '../interfaces/booking-times.interface';
import type { Booking } from '../types/booking.type';

/** Checks the rules that depend only on the request. */
export function assertValidLength({ startsAt, endsAt }: BookingTimes): void {
  const length = endsAt.getTime() - startsAt.getTime();
  // Written so that an invalid date, whose time is NaN, is rejected too.
  if (!(length > 0)) {
    throw new InvalidBookingTimesError(
      'endsAt',
      'The end must be after the start',
    );
  }
  if (length > MAX_BOOKING_HOURS * 60 * 60 * 1000) {
    throw new InvalidBookingTimesError(
      'endsAt',
      `A booking can last at most ${MAX_BOOKING_HOURS} hours`,
    );
  }
}

export function assertStartsInFuture(startsAt: Date, now: Date): void {
  if (startsAt <= now) {
    throw new InvalidBookingTimesError(
      'startsAt',
      'The start must be in the future',
    );
  }
}

/** Whether the booking gave up its time, so that any money goes back. */
export function hasEnded({ status }: Pick<Booking, 'status'>): boolean {
  return status === 'CANCELLED' || status === 'EXPIRED';
}

/** Whether a repeated idempotency key came with the same request. */
export function isSameRequest(
  booking: BookingTimes & { resourceId: string },
  request: BookingRequest,
): boolean {
  return (
    booking.resourceId === request.resourceId.toLowerCase() &&
    booking.startsAt.getTime() === request.startsAt.getTime() &&
    booking.endsAt.getTime() === request.endsAt.getTime()
  );
}
