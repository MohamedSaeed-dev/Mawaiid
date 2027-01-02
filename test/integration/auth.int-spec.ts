import { createHash } from 'node:crypto';
import {
  AuthenticationStorage,
  PasswordHasher,
  SessionService,
} from '@nestjs/authentication';
import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { SessionStoreService } from '../../src/core/auth/services/session-store.service';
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
// also delete old sessions.
const databaseName = 'mawaiid_auth_test';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('Sessions in the application', () => {
  let db: Client;
  let app: NestNodeApplication;
  let sessions: SessionService;
  let userId: string;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    await createEmptyDatabase(databaseName);
    migrateDatabase(databaseName);
    db = new Client({ connectionString: testDatabaseUrl(databaseName) });
    await db.connect();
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
    app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
    sessions = app.get(SessionService);
    userId = await createUser(db);
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
    await dropDatabase(databaseName);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Has the application believe that this much time has passed. */
  const moveClock = (start: number, passed: number): void => {
    jest.spyOn(Date, 'now').mockReturnValue(start + passed);
  };

  const saved = async (token: string) =>
    (
      await db.query<{ row: string }>(
        'SELECT sessions::text AS row FROM sessions WHERE id = $1',
        [createHash('sha256').update(token).digest('base64url')],
      )
    ).rows;

  it('are kept in PostgreSQL', () => {
    // Without a store, the package would keep them in memory and only warn.
    expect(app.get(AuthenticationStorage).sessions).toBe(
      app.get(SessionStoreService),
    );
  });

  it('accept a token until its session is ended', async () => {
    const { token, session } = await sessions.create(userId);
    expect(await sessions.validate(token)).toMatchObject({ userId });

    expect(await sessions.revoke(session.id, { userId })).toBe(true);
    expect(await sessions.validate(token)).toBeNull();
  });

  it('save the hash of a token, and never the token', async () => {
    const { token } = await sessions.create(userId);
    const rows = await saved(token);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.row).not.toContain(token);
  });

  it('end after 8 hours without use', async () => {
    const start = Date.now();
    moveClock(start, 0);
    const used = await sessions.create(userId);
    const unused = await sessions.create(userId);

    moveClock(start, 8 * HOUR - 1);
    expect(await sessions.validate(used.token)).not.toBeNull();

    // The use just before counts, so only the other one has ended.
    moveClock(start, 8 * HOUR);
    expect(await sessions.validate(used.token)).not.toBeNull();
    expect(await sessions.validate(unused.token)).toBeNull();
  });

  it('end after a day, however much they are used', async () => {
    const start = Date.now();
    moveClock(start, 0);
    const { token } = await sessions.create(userId);
    for (let hour = 1; hour < 24; hour++) {
      moveClock(start, hour * HOUR);
      expect(await sessions.validate(token)).not.toBeNull();
    }
    moveClock(start, 24 * HOUR - 1);
    expect(await sessions.validate(token)).not.toBeNull();
    moveClock(start, 24 * HOUR);
    expect(await sessions.validate(token)).toBeNull();
  });

  it('hash passwords with the approved strength', async () => {
    const hasher = app.get(PasswordHasher);
    const hash = await hasher.hash('a long enough password');
    expect(hash).toMatch(/^\$scrypt\$ln=14,r=8,p=5\$/);
    expect(await hasher.verify('a long enough password', hash)).toBe(true);
    expect(await hasher.verify('another long password', hash)).toBe(false);
  });
});
