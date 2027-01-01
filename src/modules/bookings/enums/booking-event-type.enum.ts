/** The events that bookings record in the outbox. */
export enum BookingEventType {
  Created = 'booking.created',
  Expired = 'booking.expired',
}
