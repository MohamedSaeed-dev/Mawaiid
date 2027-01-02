import { Logger } from '@nestjs/common';
import { Client } from 'pg';
import { SESSION_CLEANUP_BATCH_SIZE } from '../../src/core/auth/constants/auth.constants';
import { SessionCleanupService } from '../../src/core/auth/services/session-cleanup.service';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { testKafkaBrokers } from './kafka';
import { createUser } from './users';

// A database of its own, because every application that another test starts can
// also delete ended sessions.
const databaseName = 'mawaiid_session_cleanup_test';

describe('Session clean-up', () => {
  let db: Client;
  let prisma: PrismaService;
  let cleanup: SessionCleanupService;
  let userId: string;

  beforeAll(async () => {
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    db = new Client({ connectionString: testDatabaseUrl(databaseName) });
    await db.connect();
    prisma = new PrismaService(
      new Secrets(
        3000,
        testDatabaseUrl(databaseName),
        15,
        'mock',
        testKafkaBrokers(),
      ),
    );
    cleanup = new SessionCleanupService(prisma);
    userId = await createUser(db);
  });

  afterAll(async () => {
    await prisma?.onApplicationShutdown();
    await db?.end();
    await dropDatabase(databaseName);
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    await db.query('DELETE FROM sessions');
  });

  /** Adds sessions, last used 12 hours ago, that end this long from now. */
  const addSessions = (name: string, endsIn: string, count = 1) =>
    db.query(
      `INSERT INTO sessions (id, user_id, created_at, expires_at, last_active_at)
       SELECT $1 || n, $2, now() - interval '1 day', now() + $3::interval,
         now() - interval '12 hours'
       FROM generate_series(1, $4) AS n`,
      [name, userId, endsIn, count],
    );

  const remaining = async () =>
    (
      await db.query<{ id: string }>('SELECT id FROM sessions ORDER BY id')
    ).rows.map((row) => row.id);

  it('deletes only sessions that have ended, however long unused', async () => {
    await addSessions('ended', '-1 second');
    await addSessions('open', '1 minute');

    await cleanup.deleteEndedSessions();

    expect(await remaining()).toEqual(['open1']);
  });

  it('deletes everything when several instances run together', async () => {
    await addSessions('ended', '-1 hour', 3 * SESSION_CLEANUP_BATCH_SIZE + 1);

    await Promise.all(
      Array.from({ length: 4 }, () =>
        new SessionCleanupService(prisma).deleteEndedSessions(),
      ),
    );

    expect(await remaining()).toEqual([]);
  });

  it('skips a session that another transaction has locked', async () => {
    await addSessions('ended', '-1 hour', 2);
    await db.query('BEGIN');
    try {
      await db.query(`SELECT id FROM sessions WHERE id = 'ended1' FOR UPDATE`);
      await cleanup.deleteEndedSessions();
    } finally {
      await db.query('ROLLBACK');
    }
    expect(await remaining()).toEqual(['ended1']);
  });
});
