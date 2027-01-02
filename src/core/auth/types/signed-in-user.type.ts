import type { SessionRecord } from '@nestjs/authentication';
import type { USER_ROLES } from '../constants/user-role.constants';

/** Who sent the request. Read again for every request, so a new role counts at once. */
export type SignedInUser = {
  id: string;
  email: string;
  role: (typeof USER_ROLES)[number];
};

// Tells the package what it passes around for this application.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: SignedInUser;
    session: SessionRecord;
    sessionExtra: SignedInUser;
  }
}
