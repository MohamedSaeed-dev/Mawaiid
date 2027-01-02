import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { AdminsService } from './services/admins.service';
import { UsersService } from './services/users.service';

/** Owns the accounts. */
@Module({
  imports: [AuthModule],
  providers: [UsersService, AdminsService],
  exports: [UsersService, AdminsService],
})
export class UsersModule {}
