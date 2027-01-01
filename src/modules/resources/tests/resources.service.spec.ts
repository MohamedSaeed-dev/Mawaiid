import type { PrismaService } from '../../../core/database/services/prisma.service';
import { ResourcesService } from '../services/resources.service';

describe('ResourcesService', () => {
  it('saves the name and returns the saved resource', async () => {
    const saved = { id: '0197a000-0000-7000-8000-00000000000a' };
    const create = jest.fn().mockResolvedValue(saved);
    const service = new ResourcesService({
      client: { orm: { public: { Resource: { create } } } },
    } as unknown as PrismaService);

    expect(await service.create({ name: 'Court' })).toBe(saved);
    expect(create).toHaveBeenCalledWith({ name: 'Court' });
  });
});
