import { z } from 'zod';
import { MAX_PASSWORD_LENGTH } from '../constants/user.constants';
import { emailSchema } from './email.dto';

/**
 * The body of POST /auth/sign-in. A password that is too short for sign-up is
 * accepted here and is simply wrong.
 */
export const signInSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});

export type SignInDto = z.output<typeof signInSchema>;
