import { PasswordHasher, type SessionService } from '@nestjs/authentication';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { SignInFailedError } from '../errors/user.errors';
import { SignInService } from '../services/sign-in.service';

describe('SignInService', () => {
  const first = jest.fn();
  const create = jest.fn();
  const revoke = jest.fn();
  const hasher = new PasswordHasher({ logN: 10 });
  const verify = jest.spyOn(hasher, 'verify');
  const service = new SignInService(
    {
      client: {
        orm: {
          public: { User: { select: () => ({ where: () => ({ first }) }) } },
        },
      },
    } as unknown as PrismaService,
    hasher,
    { create, revoke } as unknown as SessionService,
  );
  const email = 'sara@example.com';
  const password = 'a long enough password';
  const expiresAt = new Date('2030-01-02T00:00:00Z');
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await hasher.hash(password);
  });

  beforeEach(() => {
    verify.mockClear();
    first.mockReset().mockResolvedValue({ id: 'sara', passwordHash });
    create
      .mockReset()
      .mockResolvedValue({ token: 'secret', session: { expiresAt } });
  });

  it('starts a session for the right password', async () => {
    expect(await service.signIn({ email, password })).toEqual({
      token: 'secret',
      expiresAt,
    });
    expect(create).toHaveBeenCalledWith('sara');
  });

  it('starts none for a wrong password', async () => {
    await expect(
      service.signIn({ email, password: 'another long password' }),
    ).rejects.toThrow(SignInFailedError);
    expect(create).not.toHaveBeenCalled();
  });

  it('checks a password even when the address has no account', async () => {
    first.mockResolvedValue(null);
    await expect(service.signIn({ email, password })).rejects.toThrow(
      SignInFailedError,
    );
    expect(verify).toHaveBeenCalledWith(password, undefined);
    expect(create).not.toHaveBeenCalled();
  });

  it('ends only the session that was used', async () => {
    await service.signOut({
      id: 'hash',
      userId: 'sara',
      createdAt: expiresAt,
      expiresAt,
      lastActiveAt: expiresAt,
    });
    expect(revoke.mock.calls).toEqual([['hash', { userId: 'sara' }]]);
  });
});
