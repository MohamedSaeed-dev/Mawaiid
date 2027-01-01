import { z } from 'zod';
import { dateTimeSchema } from './date-time.dto';

/** The body of POST /bookings. */
export const createBookingSchema = z.strictObject({
  resourceId: z.uuid(),
  startsAt: dateTimeSchema,
  endsAt: dateTimeSchema,
});

export type CreateBookingDto = z.output<typeof createBookingSchema>;
