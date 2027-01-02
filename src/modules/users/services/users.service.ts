import { PasswordHasher } from '@nestjs/authentication';
import { Injectable } from '@nestjs/common';
import { violatesConstraint } from '../../../core/database/database-error';
import { PrismaService } from '../../../core/database/services/prisma.service';
import { EmailTakenError } from '../errors/user.errors';
import type { NewUser } from '../interfaces/new-user.interface';
import { normalizeEmail } from '../rules/email-rules';
import type { User } from '../types/user.type';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
  ) {}

  /** Creates a customer. Nobody can sign up as an admin. */
  async create({ email, password }: NewUser): Promise<User> {
    const passwordHash = await this.hasher.hash(password);
    try {
      return await this.prisma.client.orm.public.User.select(
        'id',
        'email',
        'role',
      ).create({ email: normalizeEmail(email), passwordHash });
    } catch (error) {
      // Asking first would miss another sign-up at the same moment.
      if (violatesConstraint(error, 'users_email_key')) {
        throw new EmailTakenError();
      }
      throw error;
    }
  }
}
