import { z } from 'zod';

/** What the history needs from the payload of a booking's event. */
export const bookingEventPayloadSchema = z.object({ bookingId: z.uuid() });
