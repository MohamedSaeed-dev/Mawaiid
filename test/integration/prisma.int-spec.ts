import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';

const buildModule = (databaseUrl: string): Promise<TestingModule> =>
  Test.createTestingModule({ imports: [SecretsModule, PrismaModule] })
    .overrideProvider(Secrets)
    .useValue(new Secrets(3000, databaseUrl, 15, 'mock', testKafkaBrokers()))
    .compile();

describe('PrismaService', () => {
  describe('with a database', () => {
    let moduleRef: TestingModule;
    let prisma: PrismaService;

    beforeAll(async () => {
      moduleRef = await buildModule(testDatabaseUrl());
      await moduleRef.init();
      prisma = moduleRef.get(PrismaService);
    });

    afterAll(async () => {
      await moduleRef.close();
    });

    const findByName = (name: string) =>
      prisma.client.orm.public.Resource.where({ name }).first();

    it('writes and reads through the typed client', async () => {
      const created = await prisma.client.orm.public.Resource.create({
        ...COURT,
        name: 'typed client',
      });
      expect(await findByName('typed client')).toEqual(created);
      expect(created.createdAt).toBeInstanceOf(Date);
    });

    it('rolls back a transaction that throws', async () => {
      await expect(
        prisma.client.transaction(async (tx) => {
          await tx.orm.public.Resource.create({
            ...COURT,
            name: 'rolled back',
          });
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      expect(await findByName('rolled back')).toBeNull();
    });
  });

  it('refuses to start without a reachable database', async () => {
    // Port 1 is never a PostgreSQL server.
    const moduleRef = await buildModule('postgresql://u:p@127.0.0.1:1/none');
    await expect(moduleRef.init()).rejects.toThrow('ECONNREFUSED');
    await moduleRef.close();
  });
});
