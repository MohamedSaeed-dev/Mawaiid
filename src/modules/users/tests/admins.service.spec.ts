import type { PrismaService } from '../../../core/database/services/prisma.service';
import { AccountNotFoundError } from '../errors/make-admin.errors';
import { AdminsService } from '../services/admins.service';

const id = '0197a000-0000-7000-8000-00000000000a';

describe('AdminsService', () => {
  const updateAndCount = jest.fn();
  const where = jest.fn(() => ({ updateAndCount }));
  const admins = new AdminsService({
    client: { orm: { public: { User: { where } } } },
  } as unknown as PrismaService);

  it('changes only the role of the account with the id', async () => {
    updateAndCount.mockResolvedValue(1);
    await admins.add(id);
    expect(where).toHaveBeenCalledWith({ id });
    expect(updateAndCount).toHaveBeenCalledWith({ role: 'ADMIN' });
  });

  it('refuses an id that no account has', async () => {
    updateAndCount.mockResolvedValue(0);
    await expect(admins.add(id)).rejects.toThrow(AccountNotFoundError);
  });
});
