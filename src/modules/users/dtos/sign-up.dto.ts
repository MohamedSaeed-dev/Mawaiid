import { z } from 'zod';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '../constants/user.constants';
import { emailSchema } from './email.dto';

/** The body of POST /auth/sign-up. It has no role: everyone starts as a customer. */
export const signUpSchema = z.strictObject({
  email: emailSchema,
  // Length is the only rule, as OWASP advises.
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
});

export type SignUpDto = z.output<typeof signUpSchema>;
