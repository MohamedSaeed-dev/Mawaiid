import type { BookingTimes } from './booking-times.interface';

export interface BookingRequest extends BookingTimes {
  resourceId: string;
  idempotencyKey: string;
}
