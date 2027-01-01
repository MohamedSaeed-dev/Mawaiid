import { z } from 'zod';
import {
  MAX_PRICE_MINOR,
  MAX_RESOURCE_NAME_LENGTH,
} from '../constants/resource.constants';

/** The body of POST /resources. */
export const createResourceSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(MAX_RESOURCE_NAME_LENGTH)
    // PostgreSQL text cannot store the null character.
    .regex(/^\P{Cc}*$/u, 'Must not contain control characters'),
  /** The price of one booking, in the currency's smallest unit. */
  priceMinor: z.int().positive().max(MAX_PRICE_MINOR),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'Must be a three-letter currency code, such as SAR'),
});

export type CreateResourceDto = z.output<typeof createResourceSchema>;
