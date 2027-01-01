import { z } from 'zod';

/** What the API returns for a booking. Any other column is left out. */
export const bookingResponseSchema = z.object({
  id: z.uuid(),
  resourceId: z.uuid(),
  startsAt: z.date(),
  endsAt: z.date(),
  status: z.enum(['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED']),
  expiresAt: z.date().nullable(),
  createdAt: z.date(),
});

export type BookingResponseDto = z.output<typeof bookingResponseSchema>;
