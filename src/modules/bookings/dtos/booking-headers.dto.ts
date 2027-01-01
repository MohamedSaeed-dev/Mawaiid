import { z } from 'zod';

/** The headers that POST /bookings reads. */
export const bookingHeadersSchema = z.object({
  'idempotency-key': z.uuid({ error: 'Is required and must be a UUID' }),
});

export type BookingHeadersDto = z.output<typeof bookingHeadersSchema>;
