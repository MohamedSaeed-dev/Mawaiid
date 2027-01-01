import { z } from 'zod';

/** What the API returns for a resource. */
export const resourceResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.date(),
});

export type ResourceResponseDto = z.output<typeof resourceResponseSchema>;
