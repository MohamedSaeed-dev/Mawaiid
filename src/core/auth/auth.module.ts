import { AuthenticationModule } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { AUTHENTICATION_OPTIONS } from './constants/auth.constants';
import { BearerSessionService } from './services/bearer-session.service';
import { SessionCleanupService } from './services/session-cleanup.service';
import { SessionStoreService } from './services/session-store.service';

/**
 * Sets up @nestjs/authentication, which hashes passwords and manages sessions,
 * and gives it a place to keep the sessions and a way to read their tokens. Its
 * check runs before every request.
 */
@Module({
  imports: [AuthenticationModule.forRoot(AUTHENTICATION_OPTIONS)],
  providers: [SessionStoreService, BearerSessionService, SessionCleanupService],
  exports: [SessionCleanupService],
})
export class AuthModule {}
