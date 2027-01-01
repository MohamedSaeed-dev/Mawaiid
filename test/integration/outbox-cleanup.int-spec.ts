import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { CLEANUP_BATCH_SIZE } from '../../src/modules/outbox/constants/retention.constants';
import { OutboxCleanupService } from '../../src/modules/outbox/services/outbox-cleanup.service';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { testKafkaBrokers } from './kafka';

// A database of its own, because every application that another test starts
// also deletes old events.
const databaseName = 'mawaiid_outbox_cleanup_test';

describe('Outbox clean-up', () => {
  const secrets = new Secrets(
    3000,
    testDatabaseUrl(databaseName),
    15,
    'mock',
    testKafkaBrokers(),
  );
  let db: Client;
  let prisma: PrismaService;
  let cleanup: OutboxCleanupService;

  beforeAll(async () => {
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    db = new Client({ connectionString: testDatabaseUrl(databaseName) });
    await db.connect();
    prisma = new PrismaService(secrets);
    cleanup = new OutboxCleanupService(prisma);
  });

  afterAll(async () => {
    await prisma?.onApplicationShutdown();
    await db?.end();
    await dropDatabase(databaseName);
  });

  beforeEach(async () => {
    await db.query('DELETE FROM outbox_event');
  });

  /** Adds events. Without a publishing age they are unpublished. */
  const addEvents = (type: string, publishedAgo: string | null, count = 1) =>
    db.query(
      `INSERT INTO outbox_event
         (resource_id, aggregate_type, aggregate_id, event_type, payload,
          created_at, published, published_at)
       SELECT uuidv7(), 'booking', uuidv7(), $1, '{}',
         now() - interval '1 year', $2::text IS NOT NULL, now() - $2::interval
       FROM generate_series(1, $3)`,
      [type, publishedAgo, count],
    );

  const remaining = async () =>
    (
      await db.query<{ event_type: string }>(
        'SELECT event_type FROM outbox_event ORDER BY event_type',
      )
    ).rows.map((row) => row.event_type);

  it('deletes only events that were published more than 7 days ago', async () => {
    await addEvents('old', '7 days 1 minute');
    await addEvents('recent', '6 days 23 hours 59 minutes');
    await addEvents('unpublished', null);

    await expect(cleanup.deleteOldEvents()).resolves.toBe(1);

    expect(await remaining()).toEqual(['recent', 'unpublished']);
  });

  it('deletes more events than fit in one batch', async () => {
    await addEvents('old', '8 days', 2 * CLEANUP_BATCH_SIZE + 1);
    await addEvents('recent', '1 day');

    await expect(cleanup.deleteOldEvents()).resolves.toBe(
      2 * CLEANUP_BATCH_SIZE + 1,
    );

    expect(await remaining()).toEqual(['recent']);
  });

  it('deletes each event once when several instances run together', async () => {
    const count = 3 * CLEANUP_BATCH_SIZE;
    await addEvents('old', '8 days', count);

    const deleted = await Promise.all(
      Array.from({ length: 4 }, () =>
        new OutboxCleanupService(prisma).deleteOldEvents(),
      ),
    );

    expect(deleted.reduce((sum, each) => sum + each, 0)).toBe(count);
    expect(await remaining()).toEqual([]);
  });

  it('skips an event that another transaction has locked', async () => {
    await addEvents('locked', '8 days');
    await addEvents('old', '8 days');
    await db.query('BEGIN');
    try {
      await db.query(
        `SELECT id FROM outbox_event WHERE event_type = 'locked' FOR UPDATE`,
      );
      await expect(cleanup.deleteOldEvents()).resolves.toBe(1);
    } finally {
      await db.query('ROLLBACK');
    }

    expect(await remaining()).toEqual(['locked']);
    await expect(cleanup.deleteOldEvents()).resolves.toBe(1);
  });

  it('runs when the application starts', async () => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    await addEvents('old', '8 days');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(secrets)
      .compile();
    const app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
    // Closing waits for the run that the start began.
    await app.close();

    expect(await remaining()).toEqual([]);
  });
});
