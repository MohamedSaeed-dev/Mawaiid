import { PasswordHasher } from '@nestjs/authentication';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { UsersService } from '../services/users.service';

// A taken address is tested against PostgreSQL in test/integration.
describe('UsersService', () => {
  const create = jest.fn();
  const hasher = new PasswordHasher({ logN: 10 });
  const users = new UsersService(
    {
      client: { orm: { public: { User: { select: () => ({ create }) } } } },
    } as unknown as PrismaService,
    hasher,
  );
  const password = 'a long enough password';

  beforeEach(() => {
    create.mockReset().mockResolvedValue({ id: 'saved' });
  });

  it('saves a hash that verifies, never the password or a role', async () => {
    await users.create({ email: 'Sara@Example.com', password });

    const [saved] = create.mock.calls[0] as [Record<string, string>];
    expect(Object.keys(saved).sort()).toEqual(['email', 'passwordHash']);
    expect(saved['email']).toBe('sara@example.com');
    expect(saved['passwordHash']).not.toContain(password);
    expect(await hasher.verify(password, saved['passwordHash']!)).toBe(true);
  });

  it('passes another failure on to its caller', async () => {
    const error = new Error('no connection');
    create.mockRejectedValueOnce(error);
    await expect(
      users.create({ email: 'sara@example.com', password }),
    ).rejects.toBe(error);
  });
});
