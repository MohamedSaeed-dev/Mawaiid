import type { PrismaService } from '../../../core/database/services/prisma.service';
import { ResourcesService } from '../services/resources.service';

describe('ResourcesService', () => {
  it('saves the name and price, and returns the saved resource', async () => {
    const saved = { id: '0197a000-0000-7000-8000-00000000000a' };
    const create = jest.fn().mockResolvedValue(saved);
    const service = new ResourcesService({
      client: { orm: { public: { Resource: { create } } } },
    } as unknown as PrismaService);

    const resource = { name: 'Court', priceMinor: 10000, currency: 'SAR' };
    expect(await service.create(resource)).toBe(saved);
    expect(create).toHaveBeenCalledWith(resource);
  });
});
