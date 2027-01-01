import { z } from 'zod';
import { MAX_AVAILABILITY_DAYS } from '../constants/booking.constants';
import { dateTimeSchema } from './date-time.dto';

/** The query of GET /resources/:id/availability. */
export const availabilityQuerySchema = z
  .strictObject({ from: dateTimeSchema, to: dateTimeSchema })
  .refine(({ from, to }) => to > from, {
    path: ['to'],
    error: 'Must be after "from"',
  })
  .refine(
    ({ from, to }) =>
      to.getTime() - from.getTime() <=
      MAX_AVAILABILITY_DAYS * 24 * 60 * 60 * 1000,
    {
      path: ['to'],
      error: `Must be at most ${MAX_AVAILABILITY_DAYS} days after "from"`,
    },
  );

export type AvailabilityQueryDto = z.output<typeof availabilityQuerySchema>;
