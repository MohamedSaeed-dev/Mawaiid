import { z } from 'zod';
import { USER_ROLES } from '../../../core/auth/constants/user-role.constants';

/** What the API returns for an account. The password hash is left out. */
export const userResponseSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  role: z.enum(USER_ROLES),
});

export type UserResponseDto = z.output<typeof userResponseSchema>;
