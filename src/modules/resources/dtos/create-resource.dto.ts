import { z } from 'zod';
import { MAX_RESOURCE_NAME_LENGTH } from '../constants/resource.constants';

/** The body of POST /resources. */
export const createResourceSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(MAX_RESOURCE_NAME_LENGTH)
    // PostgreSQL text cannot store the null character.
    .regex(/^\P{Cc}*$/u, 'Must not contain control characters'),
});

export type CreateResourceDto = z.output<typeof createResourceSchema>;
