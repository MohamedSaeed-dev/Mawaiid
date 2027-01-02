import { randomUUID } from 'node:crypto';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { Secrets } from '../../src/core/secrets/secrets';
import { makeAdmin } from '../../src/make-admin';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { COURT } from './resources';
import { signInAs } from './sign-in';
import { createUser } from './users';

describe('The make-admin command', () => {
  const databaseUrl = process.env['DATABASE_URL'];
  let db: Client;
  let output: jest.SpyInstance;
  let errors: jest.SpyInstance;

  beforeAll(async () => {
    // The command reads its settings from the environment, as on a server.
    process.env['DATABASE_URL'] = testDatabaseUrl();
    db = new Client({ connectionString: testDatabaseUrl() });
    await db.connect();
  });

  afterAll(async () => {
    process.env['DATABASE_URL'] = databaseUrl;
    await db?.end();
  });

  beforeEach(() => {
    output = jest.spyOn(console, 'log').mockReturnValue();
    errors = jest.spyOn(console, 'error').mockReturnValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const roleOf = async (id: string): Promise<string> =>
    (await db.query('SELECT role FROM users WHERE id = $1', [id])).rows[0].role;

  it('makes only the given account an admin', async () => {
    const id = await createUser(db);
    const other = await createUser(db);

    expect(await makeAdmin([id])).toBe(0);

    expect(await roleOf(id)).toBe('ADMIN');
    expect(await roleOf(other)).toBe('CUSTOMER');
    expect(output).toHaveBeenCalledWith(`The account ${id} is an admin`);
  });

  it('counts from the next request of a token that already exists', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, testDatabaseUrl(), 15, 'mock', testKafkaBrokers()),
      )
      .compile();
    const app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    try {
      await app.init();
      const { id, headers } = await signInAs(app, 'CUSTOMER');
      const create = async (): Promise<number> =>
        (
          await app.inject({
            method: 'POST',
            url: '/resources',
            payload: COURT,
            headers,
          })
        ).statusCode;

      expect(await create()).toBe(403);
      expect(await makeAdmin([id])).toBe(0);
      expect(await create()).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('can be repeated', async () => {
    const id = await createUser(db, { role: 'ADMIN' });
    expect(await makeAdmin([id])).toBe(0);
    expect(await roleOf(id)).toBe('ADMIN');
  });

  it('refuses an email address, even one that has an account', async () => {
    const email = `${randomUUID()}@example.com`;
    const id = await createUser(db, { email });

    expect(await makeAdmin([email])).toBe(1);

    expect(await roleOf(id)).toBe('CUSTOMER');
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining('Give one account id'),
    );
  });

  it('says so when no account has the id', async () => {
    const id = randomUUID();
    expect(await makeAdmin([id])).toBe(1);
    expect(errors).toHaveBeenCalledWith(`No account has the id ${id}`);
  });
});
