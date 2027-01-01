import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import { BookingsModule } from '../../src/modules/bookings/bookings.module';
import { ResourceTransactionService } from '../../src/modules/bookings/services/resource-transaction.service';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';

describe('ResourceTransactionService', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let transactions: ResourceTransactionService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [SecretsModule, PrismaModule, BookingsModule],
    })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, testDatabaseUrl(), 15, 'mock', testKafkaBrokers()),
      )
      .compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    transactions = moduleRef.get(ResourceTransactionService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  const createResource = async (): Promise<string> =>
    (await prisma.client.orm.public.Resource.create(COURT)).id;

  it('completes both transactions after a real deadlock', async () => {
    const [a, b] = [await createResource(), await createResource()];
    // Resolves once both transactions hold their first lock.
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => (openGate = resolve));
    let attempts = 0;
    const lockBoth = (first: string, second: string) =>
      transactions.run(first, async (tx) => {
        if (++attempts === 2) openGate();
        await gate;
        await tx.orm.public.Resource.where({ id: second })
          .forNoKeyUpdate()
          .first();
        await tx.orm.public.Resource.where({ id: second }).updateAll({
          name: `Locked after ${first}`,
        });
      });

    await Promise.all([lockBoth(a, b), lockBoth(b, a)]);

    // Two first attempts, and one retry of the transaction that lost.
    expect(attempts).toBe(3);
    const nameOf = async (id: string) =>
      (await prisma.client.orm.public.Resource.where({ id }).first())?.name;
    expect(await nameOf(a)).toBe(`Locked after ${b}`);
    expect(await nameOf(b)).toBe(`Locked after ${a}`);
  });
});
