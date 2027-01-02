import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { SignedInUser } from '../types/signed-in-user.type';

/**
 * Lets only admins through. It runs after the global check, which reads the user
 * again for every request. Without a user it refuses, even on a route that is
 * marked @Public() by mistake.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: SignedInUser | null }>();
    if (user?.role !== 'ADMIN') throw new ForbiddenException();
    return true;
  }
}
