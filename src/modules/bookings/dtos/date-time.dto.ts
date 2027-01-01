import { z } from 'zod';

/** A time in a request. The offset is required, so it is never ambiguous. */
export const dateTimeSchema = z.iso
  .datetime({
    offset: true,
    error: 'Must be an ISO 8601 date and time with a UTC offset',
    // Without this, later checks would run on the text instead of a Date.
    abort: true,
  })
  .transform((value) => new Date(value));
