import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';

// Booking creation decides what to answer from these codes, so they must reach
// the application through Prisma unchanged.
describe('PostgreSQL errors through Prisma', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let userId: string;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [SecretsModule, PrismaModule],
    })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, testDatabaseUrl(), 15, 'mock', testKafkaBrokers()),
      )
      .compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    userId = (
      await prisma.client.orm.public.User.create({
        email: `${randomUUID()}@example.com`,
        passwordHash: '!',
      })
    ).id;
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  const createResource = async (): Promise<string> =>
    (await prisma.client.orm.public.Resource.create(COURT)).id;

  const book = (resourceId: string, hour: number, idempotencyKey?: string) =>
    prisma.client.orm.public.Booking.create({
      userId,
      resourceId,
      startsAt: new Date(Date.UTC(2030, 0, 1, hour)),
      endsAt: new Date(Date.UTC(2030, 0, 1, hour + 1)),
      idempotencyKey: idempotencyKey ?? null,
    });

  it('reports an overlap', async () => {
    const resourceId = await createResource();
    await book(resourceId, 10);
    await expect(book(resourceId, 10)).rejects.toMatchObject({
      sqlState: '23P01',
      constraint: 'booking_no_overlap',
    });
  });

  it('reports a repeated idempotency key', async () => {
    const resourceId = await createResource();
    const key = randomUUID();
    await book(resourceId, 10, key);
    await expect(book(resourceId, 12, key)).rejects.toMatchObject({
      sqlState: '23505',
      constraint: 'bookings_user_id_idempotency_key_key',
    });
  });

  it('reports a deadlock', async () => {
    const [a, b] = [await createResource(), await createResource()];
    // Resolves once both transactions hold their first lock.
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => (openGate = resolve));
    let holding = 0;
    const lockBoth = (first: string, second: string) =>
      prisma.client.transaction(async (tx) => {
        const lock = (id: string) =>
          tx.orm.public.Resource.where({ id }).forNoKeyUpdate().first();
        await lock(first);
        if (++holding === 2) openGate();
        await gate;
        await lock(second);
      });
    const results = await Promise.allSettled([lockBoth(a, b), lockBoth(b, a)]);
    const failures = results.filter((result) => result.status === 'rejected');
    expect(failures).toHaveLength(1);
    expect(failures[0]!.reason).toMatchObject({ sqlState: '40P01' });
  });

  it('reports a lock that took too long', async () => {
    const id = await createResource();
    await prisma.client.transaction(async (holder) => {
      await holder.orm.public.Resource.where({ id }).forNoKeyUpdate().first();
      await expect(
        prisma.client.transaction(async (tx) => {
          await tx.query(
            tx.raw.sql`SELECT set_config('lock_timeout', '50ms', true) AS value`
              .returnsRow({ value: 'pg/text@1' })
              .build(),
          );
          await tx.orm.public.Resource.where({ id }).forNoKeyUpdate().first();
        }),
      ).rejects.toMatchObject({ sqlState: '55P03' });
    });
  });
});
