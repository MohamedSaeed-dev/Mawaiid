import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { AuthController } from './controllers/auth.controller';
import { AdminsService } from './services/admins.service';
import { SignInService } from './services/sign-in.service';
import { UsersService } from './services/users.service';

/** Owns the accounts, and the requests that sign people up, in and out. */
@Module({
  imports: [AuthModule],
  controllers: [AuthController],
  providers: [UsersService, SignInService, AdminsService],
  exports: [UsersService, AdminsService],
})
export class UsersModule {}
