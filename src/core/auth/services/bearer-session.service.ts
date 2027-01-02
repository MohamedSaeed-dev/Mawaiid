import {
  AuthenticationError,
  AuthenticationProvider,
  AuthenticationRegistry,
  type AuthenticationResult,
  SessionService,
} from '@nestjs/authentication';
import { type ExecutionContext, Injectable } from '@nestjs/common';
import { INVALID_TOKEN_CHALLENGE } from '../constants/auth.constants';

/**
 * Tells the package's check who sent a request, from the token in the header
 * "Authorization: Bearer <token>". The package offers this only for a cookie or
 * a signed token.
 */
@Injectable()
export class BearerSessionService extends AuthenticationProvider {
  constructor(
    private readonly sessions: SessionService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  /** Returns null when there is no token, and throws when there is a wrong one. */
  async authenticate(
    context: ExecutionContext,
  ): Promise<AuthenticationResult | null> {
    const [scheme, ...token] = (
      this.header(context, 'authorization') ?? ''
    ).split(' ');
    if (scheme?.toLowerCase() !== 'bearer') return null;

    const session = await this.sessions.validate(token.join(' ').trim());
    // The store reads the user in the same query as the session.
    const user = session?.extra;
    if (!session || !user) {
      throw new AuthenticationError('The token is not valid', {
        challenge: INVALID_TOKEN_CHALLENGE,
      });
    }
    return { user, session };
  }

  /** What the 401 asks for when the request has no token. */
  override challenge(): string {
    return 'Bearer';
  }
}
