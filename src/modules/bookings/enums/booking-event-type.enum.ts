/** The events that bookings record in the outbox. */
export enum BookingEventType {
  Created = 'booking.created',
  Confirmed = 'booking.confirmed',
  Cancelled = 'booking.cancelled',
  Expired = 'booking.expired',
}
