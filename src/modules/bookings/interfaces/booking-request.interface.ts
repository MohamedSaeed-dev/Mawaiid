import type { BookingTimes } from './booking-times.interface';

export interface BookingRequest extends BookingTimes {
  /** Who makes the booking, and owns it from then on. */
  userId: string;
  resourceId: string;
  idempotencyKey: string;
}
