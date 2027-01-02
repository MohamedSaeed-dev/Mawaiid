import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import { UsersService } from './services/users.service';

/** Owns the accounts. */
@Module({
  imports: [AuthModule],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
