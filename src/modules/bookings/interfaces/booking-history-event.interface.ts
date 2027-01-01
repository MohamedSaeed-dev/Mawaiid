/** Something that happened to a booking. */
export interface BookingHistoryEvent {
  type: string;
  recordedAt: Date;
}
