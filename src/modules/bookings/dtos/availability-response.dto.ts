import { z } from 'zod';

/** When a resource is busy. It never says which bookings or whose they are. */
export const availabilityResponseSchema = z.object({
  resourceId: z.uuid(),
  from: z.date(),
  to: z.date(),
  busy: z.array(z.object({ startsAt: z.date(), endsAt: z.date() })),
});

export type AvailabilityResponseDto = z.output<
  typeof availabilityResponseSchema
>;
