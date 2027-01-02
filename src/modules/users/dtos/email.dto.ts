import { z } from 'zod';
import { MAX_EMAIL_LENGTH } from '../constants/user.constants';
import { normalizeEmail } from '../rules/email-rules';

/** An address, in the form in which it is saved and looked up. */
export const emailSchema = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email().max(MAX_EMAIL_LENGTH));
