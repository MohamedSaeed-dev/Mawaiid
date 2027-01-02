import {
  PasswordHasher,
  type SessionRecord,
  SessionService,
} from '@nestjs/authentication';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { SignInResponseDto } from '../dtos/sign-in-response.dto';
import type { SignInDto } from '../dtos/sign-in.dto';
import { SignInFailedError } from '../errors/user.errors';

/** Starts and ends the sessions of people who have an account. */
@Injectable()
export class SignInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
  ) {}

  async signIn({ email, password }: SignInDto): Promise<SignInResponseDto> {
    const user = await this.prisma.client.orm.public.User.select(
      'id',
      'passwordHash',
    )
      .where({ email })
      .first();
    // Also runs without an account, and then takes as long as for a wrong
    // password. The time would otherwise show which addresses have an account.
    const valid = await this.hasher.verify(password, user?.passwordHash);
    if (!user || !valid) throw new SignInFailedError();

    const { token, session } = await this.sessions.create(user.id);
    return { token, expiresAt: session.expiresAt };
  }

  /** Ends this session only. Other devices of the user stay signed in. */
  async signOut({ id, userId }: SessionRecord): Promise<void> {
    await this.sessions.revoke(id, { userId });
  }
}
