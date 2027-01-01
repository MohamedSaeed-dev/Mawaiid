import { z } from 'zod';

/**
 * What happened to a booking, oldest first. The list can be a few seconds
 * behind the booking, because the events arrive through Kafka.
 */
export const bookingHistoryResponseSchema = z.object({
  bookingId: z.uuid(),
  events: z.array(
    z.object({
      // Text, because one unknown type must not make the history unreadable.
      type: z.string(),
      recordedAt: z.date(),
    }),
  ),
});

export type BookingHistoryResponseDto = z.output<
  typeof bookingHistoryResponseSchema
>;
