import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { Client } from 'pg';
import { SessionStoreService } from '../../src/core/auth/services/session-store.service';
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

// A database of its own. The package's tests use sessions that ended long ago,
// which an application that another test starts could delete.
const databaseName = 'mawaiid_session_store_test';

/**
 * The package's tests name users "user-<uuid>" and never create them. The real
 * table accepts only the id of an existing account, and stays that strict here.
 * So this only creates the account and translates the name. Every call reaches
 * the real store, and its result and errors come back unchanged.
 */
class WithAccounts implements SessionStore {
  private readonly accounts = new Map<string, Promise<unknown>>();

  constructor(
    private readonly store: SessionStore,
    private readonly db: Client,
  ) {}

  async createSession(session: SessionRecord): Promise<void> {
    const userId = toId(session.userId);
    // Only once for each user, so that it does not slow down the later calls
    // of a test that depends on their timing.
    if (!this.accounts.has(userId)) {
      this.accounts.set(userId, createUser(this.db, { id: userId }));
    }
    await this.accounts.get(userId);
    return this.store.createSession({ ...session, userId });
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const session = await this.store.getSession(id);
    return session && toNamed(session);
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    return (await this.store.listUserSessions(toId(userId))).map(toNamed);
  }

  touchSession(id: string, lastActiveAt: Date): Promise<void> {
    return this.store.touchSession(id, lastActiveAt);
  }

  deleteSession(id: string): Promise<boolean> {
    return this.store.deleteSession(id);
  }

  deleteUserSessions(userId: string): Promise<void> {
    return this.store.deleteUserSessions(toId(userId));
  }
}

const toId = (name: string): string => name.replace(/^user-/, '');
const toNamed = (session: SessionRecord): SessionRecord => ({
  ...session,
  userId: `user-${session.userId}`,
});

describe('SessionStoreService', () => {
  let db: Client;
  let prisma: PrismaService;
  let store: SessionStoreService;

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
    store = new SessionStoreService(prisma, new AuthenticationStorage());
  });

  afterAll(async () => {
    await prisma?.onApplicationShutdown();
    await db?.end();
    await dropDatabase(databaseName);
  });

  describe("passes the package's own tests", () => {
    const tests = authenticationStoreContract(
      () => ({ sessions: new WithAccounts(store, db) }),
      { contracts: ['sessions'], concurrent: true },
    );

    it.each(tests.map((test) => [test.name, () => test.run()] as const))(
      '%s',
      async (_name, run) => {
        await run();
      },
    );
  });

  const session = (userId: string): SessionRecord => ({
    id: 'hash',
    userId,
    createdAt: new Date(0),
    expiresAt: new Date(1000),
    lastActiveAt: new Date(0),
  });

  it('refuses a session of an account that does not exist', async () => {
    await expect(
      store.createSession(session('0197f000-0000-7000-8000-000000000000')),
    ).rejects.toMatchObject({ constraint: 'sessions_user_id_fkey' });
  });

  it('loses the sessions of an account that is deleted', async () => {
    const userId = await createUser(db);
    await store.createSession(session(userId));
    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    expect(await store.getSession('hash')).toBeUndefined();
  });
});
