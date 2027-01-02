import { z } from 'zod';

/** What a successful sign-in returns. The token cannot be shown again. */
export const signInResponseSchema = z.object({
  token: z.string(),
  /** When it ends at the latest. It ends sooner if it is not used. */
  expiresAt: z.date(),
});

export type SignInResponseDto = z.output<typeof signInResponseSchema>;
