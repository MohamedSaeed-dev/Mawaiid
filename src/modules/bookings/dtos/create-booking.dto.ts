import { z } from 'zod';

const dateTime = z.iso
  .datetime({
    offset: true,
    error: 'Must be an ISO 8601 date and time with a UTC offset',
  })
  .transform((value) => new Date(value));

/** The body of POST /bookings. */
export const createBookingSchema = z.strictObject({
  resourceId: z.uuid(),
  startsAt: dateTime,
  endsAt: dateTime,
});

export type CreateBookingDto = z.output<typeof createBookingSchema>;
