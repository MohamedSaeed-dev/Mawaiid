import type { Booking } from '../types/booking.type';

export interface BookingResult {
  booking: Booking;
  /** False when an earlier request with the same key made the booking. */
  created: boolean;
}
