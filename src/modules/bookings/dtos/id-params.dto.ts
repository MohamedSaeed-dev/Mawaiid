import { z } from 'zod';

/** The id in a path, such as /bookings/:id. */
export const idParamsSchema = z.object({ id: z.uuid() });

export type IdParamsDto = z.output<typeof idParamsSchema>;
