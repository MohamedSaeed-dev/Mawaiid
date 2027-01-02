import { z } from 'zod';
import { MAX_EMAIL_LENGTH } from '../constants/user.constants';

/** An address in lower case, as it is saved and looked up. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(MAX_EMAIL_LENGTH));
