import { z } from 'zod';

/**
 * What happened to a booking, oldest first. The list can be behind the booking,
 * because the events arrive through Kafka.
 */
export const bookingHistoryResponseSchema = z.object({
  bookingId: z.uuid(),
  events: z.array(
    z.object({
      // Not an enum: one unknown type must not make the history unreadable.
      type: z.string(),
      recordedAt: z.date(),
    }),
  ),
});

export type BookingHistoryResponseDto = z.output<
  typeof bookingHistoryResponseSchema
>;
