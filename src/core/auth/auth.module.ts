import { AuthenticationModule } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { AUTHENTICATION_OPTIONS } from './constants/auth.constants';
import { SessionCleanupService } from './services/session-cleanup.service';
import { SessionStoreService } from './services/session-store.service';

/**
 * Sets up @nestjs/authentication, which hashes passwords and manages sessions,
 * and gives it a place to keep the sessions.
 */
@Module({
  imports: [AuthenticationModule.forRoot(AUTHENTICATION_OPTIONS)],
  providers: [SessionStoreService, SessionCleanupService],
  exports: [SessionCleanupService],
})
export class AuthModule {}
