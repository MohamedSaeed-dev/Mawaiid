import type { AuthenticationModuleForRootOptions } from '@nestjs/authentication';

/** How accounts are protected. What is not set here is the package's default. */
export const AUTHENTICATION_OPTIONS = {
  // A sign-in ends after a day, and sooner if it is not used for 8 hours.
  session: { absoluteTtl: '1d', idleTtl: '8h' },
  // The strength OWASP lists as equal to the package's default. It needs 16 MiB
  // for each password instead of 128.
  password: { logN: 14, r: 8, p: 5 },
  // No request needs a sign-in yet, because there is no way to sign in.
  globalGuard: false,
} as const satisfies AuthenticationModuleForRootOptions;

/** How many ended sessions one statement deletes. */
export const SESSION_CLEANUP_BATCH_SIZE = 1000;
