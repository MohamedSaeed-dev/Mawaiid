import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { Secrets } from '../../src/core/secrets/secrets';
import {
  createEmptyDatabase,
  dropDatabase,
  execute,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { testKafkaBrokers } from './kafka';

// A database of its own, because these tests damage it on purpose.
const databaseName = 'mawaiid_startup_test';

const NO_OVERLAP =
  'booking_no_overlap (exclusion constraint on public.bookings)';
const IDEMPOTENCY_KEY =
  'bookings_user_id_idempotency_key_key (unique constraint on public.bookings)';

describe('Schema check at startup', () => {
  /** Starts the whole application, up to the point where it would listen. */
  const start = async (): Promise<void> => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(
          3000,
          testDatabaseUrl(databaseName),
          15,
          'mock',
          testKafkaBrokers(),
        ),
      )
      .compile();
    const app = moduleRef.createNestApplication(new NodeAdapter());
    try {
      await app.init();
    } finally {
      await app.close();
    }
  };

  const dropConstraint = (name: string): Promise<void> =>
    execute(
      testDatabaseUrl(databaseName),
      `ALTER TABLE public.bookings DROP CONSTRAINT "${name}"`,
    );

  beforeEach(async () => {
    await createEmptyDatabase(databaseName);
  });

  afterAll(async () => {
    await dropDatabase(databaseName);
  });

  it('starts on a migrated database', async () => {
    migrateDatabase(databaseName);
    await expect(start()).resolves.toBeUndefined();
  });

  it('refuses an empty database and names both constraints', async () => {
    await expect(start()).rejects.toThrow(`${NO_OVERLAP}, ${IDEMPOTENCY_KEY}`);
  });

  it.each([
    ['booking_no_overlap', NO_OVERLAP],
    ['bookings_user_id_idempotency_key_key', IDEMPOTENCY_KEY],
  ])('refuses a database without %s', async (name, description) => {
    migrateDatabase(databaseName);
    await dropConstraint(name);
    await expect(start()).rejects.toThrow(
      `missing required constraints: ${description}. `,
    );
  });
});
