import type { Booking } from '../types/booking.type';

/** A hold ends after some minutes, or when its booking starts if sooner. */
export function holdEnd(now: Date, minutes: number, startsAt: Date): Date {
  return new Date(
    Math.min(now.getTime() + minutes * 60 * 1000, startsAt.getTime()),
  );
}

/** Whether a hold was not paid in time but is still saved as PENDING. */
export function hasLapsed(
  { status, expiresAt }: Pick<Booking, 'status' | 'expiresAt'>,
  now: Date,
): boolean {
  return status === 'PENDING' && expiresAt !== null && expiresAt <= now;
}

/** How clients see a booking: a lapsed hold is EXPIRED before it is saved so. */
export function asShown(booking: Booking, now: Date): Booking {
  return hasLapsed(booking, now) ? { ...booking, status: 'EXPIRED' } : booking;
}
