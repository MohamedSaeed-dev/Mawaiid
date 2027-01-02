import { randomUUID } from 'node:crypto';
import { SessionService } from '@nestjs/authentication';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { SignedInUser } from '../../src/core/auth/types/signed-in-user.type';
import { PrismaService } from '../../src/core/database/services/prisma.service';

/**
 * Signs in as a new account with this role, and returns its id and the headers
 * that its requests need. It skips the password, which takes long to check on
 * purpose: signing-in.int-spec.ts tests the real requests.
 */
export async function signInAs(
  app: NestNodeApplication,
  role: SignedInUser['role'],
): Promise<{ id: string; headers: { authorization: string } }> {
  const { id } = await app.get(PrismaService).client.orm.public.User.create({
    email: `${randomUUID()}@example.com`,
    passwordHash: '!',
    role,
  });
  const { token } = await app.get(SessionService).create(id);
  return { id, headers: { authorization: `Bearer ${token}` } };
}
