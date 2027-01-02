import { PasswordHasher } from '@nestjs/authentication';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import { EmailTakenError } from '../../src/modules/users/errors/user.errors';
import { UsersService } from '../../src/modules/users/services/users.service';
import { UsersModule } from '../../src/modules/users/users.module';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';
import { createUser } from './users';

const password = 'a long enough password';

describe('Accounts', () => {
  let db: Client;
  let moduleRef: TestingModule;
  let users: UsersService;

  // Without AppModule, as a command on the server would load it: no jobs, no
  // publisher and no consumer.
  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    db = new Client({ connectionString: testDatabaseUrl() });
    await db.connect();
    moduleRef = await Test.createTestingModule({
      imports: [SecretsModule, PrismaModule, UsersModule],
    })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, testDatabaseUrl(), 15, 'mock', testKafkaBrokers()),
      )
      .compile();
    await moduleRef.init();
    users = moduleRef.get(UsersService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await db?.end();
    jest.restoreAllMocks();
  });

  const newEmail = () => `${randomUUID()}@example.com`;

  it('creates a customer, and does not return the password hash', async () => {
    const email = newEmail();
    const user = await users.create({ email: email.toUpperCase(), password });
    expect(user).toEqual({
      id: expect.any(String) as string,
      email,
      role: 'CUSTOMER',
    });
  });

  it('creates one account when one address signs up several times at once', async () => {
    const email = newEmail();
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, n) =>
        users.create({
          email: n % 2 ? email : email.toUpperCase(),
          password,
        }),
      ),
    );
    const refused = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );
    expect(refused).toHaveLength(9);
    for (const error of refused) expect(error).toBeInstanceOf(EmailTakenError);

    const { rows } = await db.query(
      'SELECT count(*)::int AS count FROM users WHERE email = $1',
      [email],
    );
    expect(rows).toEqual([{ count: 1 }]);
  });

  it('accepts only addresses in lower case in the database', async () => {
    await expect(
      createUser(db, { email: `A${newEmail()}` }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  // For an account that nobody may sign in to.
  it('refuses every password for a hash of "!", without an error', async () => {
    const hasher = moduleRef.get(PasswordHasher);
    expect(await hasher.verify(password, '!')).toBe(false);
    expect(await hasher.verify('!', '!')).toBe(false);
  });
});
