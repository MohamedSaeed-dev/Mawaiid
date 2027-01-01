import { z } from 'zod';

/** The Idempotency-Key header of POST /bookings. */
export const idempotencyKeySchema = z.uuid({
  error: 'The Idempotency-Key header is required and must be a UUID',
});
