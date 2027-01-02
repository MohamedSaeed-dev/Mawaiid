import { createHash, randomUUID } from 'node:crypto';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import {
  badRequestSchema,
  conflictSchema,
  unauthorizedSchema,
} from '../../src/common/dtos/error-envelope.dto';
import { Secrets } from '../../src/core/secrets/secrets';
import { execute, testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';

describe('Signing in', () => {
  let app: NestNodeApplication;
  const password = 'correct horse battery';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, testDatabaseUrl(), 15, 'mock', testKafkaBrokers()),
      )
      .compile();
    app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const newEmail = () => `${randomUUID()}@example.com`;

  const post = (url: string, payload: object) =>
    app.inject({ method: 'POST', url, payload });

  const signUp = (email: string) => post('/auth/sign-up', { email, password });

  const signIn = (email: string, tried = password) =>
    post('/auth/sign-in', { email, password: tried });

  const withToken = (method: 'GET' | 'POST', url: string, token: string) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` } });

  const me = (token: string) => withToken('GET', '/auth/me', token);

  const newToken = async (): Promise<string> => {
    const email = newEmail();
    await signUp(email);
    return (await signIn(email)).json().data.token;
  };

  describe('POST /auth/sign-up', () => {
    it('answers 201 with a customer and no password', async () => {
      const email = newEmail();
      const response = await signUp(email);
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        success: true,
        statusCode: 201,
        data: { id: expect.any(String), email, role: 'CUSTOMER' },
      });
    });

    it('answers 400 for a role, so nobody can make themselves an admin', async () => {
      const response = await post('/auth/sign-up', {
        email: newEmail(),
        password,
        role: 'ADMIN',
      });
      expect(response.statusCode).toBe(400);
      badRequestSchema.parse(response.json());
    });

    it('answers 409 for an address that is taken, in any letter case', async () => {
      const email = newEmail();
      await signUp(email);
      const response = await signUp(email.toUpperCase());
      expect(response.statusCode).toBe(409);
      expect(conflictSchema.parse(response.json()).error).toMatchObject({
        code: 'EMAIL_TAKEN',
        details: null,
      });
    });

    it('creates one account for simultaneous requests', async () => {
      const email = newEmail();
      const answers = await Promise.all(
        Array.from({ length: 5 }, () => signUp(email)),
      );
      expect(
        answers.map(({ statusCode }) => statusCode).sort((a, b) => a - b),
      ).toEqual([201, 409, 409, 409, 409]);
    });
  });

  describe('POST /auth/sign-in', () => {
    it('answers 200 with a token that ends within a day', async () => {
      const email = newEmail();
      await signUp(email);
      const before = Date.now();
      const response = await signIn(email);
      expect(response.statusCode).toBe(200);
      const { token, expiresAt } = response.json().data;
      const day = 24 * 60 * 60 * 1000;
      expect(Date.parse(expiresAt)).toBeGreaterThanOrEqual(before + day);
      expect(Date.parse(expiresAt)).toBeLessThanOrEqual(Date.now() + day);
      expect((await me(token)).json().data.email).toBe(email);
    });

    it('sets no cookie', async () => {
      const email = newEmail();
      await signUp(email);
      expect((await signIn(email)).headers['set-cookie']).toBeUndefined();
    });

    it('answers a wrong password and an unknown address in the same way', async () => {
      const email = newEmail();
      await signUp(email);
      const wrong = await signIn(email, 'not the right password');
      const unknown = await signIn(newEmail());
      expect([wrong.statusCode, unknown.statusCode]).toEqual([401, 401]);
      expect(unknown.json()).toEqual(wrong.json());
      expect(unauthorizedSchema.parse(wrong.json()).error.code).toBe(
        'SIGN_IN_FAILED',
      );
    });

    it('refuses every password for an account that cannot sign in', async () => {
      const email = newEmail();
      await execute(
        testDatabaseUrl(),
        `INSERT INTO users (email, password_hash) VALUES ('${email}', '!')`,
      );
      for (const tried of ['!', password]) {
        const response = await signIn(email, tried);
        expect(response.statusCode).toBe(401);
        expect(unauthorizedSchema.parse(response.json()).error.code).toBe(
          'SIGN_IN_FAILED',
        );
      }
    });
  });

  describe('POST /auth/sign-out', () => {
    it('ends the token that was used, and no other', async () => {
      const email = newEmail();
      await signUp(email);
      const first = (await signIn(email)).json().data.token;
      const second = (await signIn(email)).json().data.token;
      const response = await withToken('POST', '/auth/sign-out', first);
      expect(response.statusCode).toBe(200);
      expect((await me(first)).statusCode).toBe(401);
      expect((await me(second)).statusCode).toBe(200);
    });
  });

  describe('a saved session', () => {
    const query = (sql: string, token: string) =>
      execute(testDatabaseUrl(), sql.replace('$id', `'${idOf(token)}'`));

    /** The package saves the hash of a token as the id of its session. */
    const idOf = (token: string) =>
      createHash('sha256').update(token).digest('base64url');

    it.each([
      ['a day', "expires_at = now() - interval '1 second'"],
      [
        '8 hours without use',
        "last_active_at = now() - interval '8 hours 1 second'",
      ],
    ])('no longer signs anyone in after %s', async (_name, change) => {
      const token = await newToken();
      expect((await me(token)).statusCode).toBe(200);
      await query(`UPDATE sessions SET ${change} WHERE id = $id`, token);
      expect((await me(token)).statusCode).toBe(401);
    });

    it('shows a new role from the next request', async () => {
      const token = await newToken();
      expect((await me(token)).json().data.role).toBe('CUSTOMER');
      await query(
        `UPDATE users SET role = 'ADMIN'
         WHERE id = (SELECT user_id FROM sessions WHERE id = $id)`,
        token,
      );
      expect((await me(token)).json().data.role).toBe('ADMIN');
    });
  });

  describe('the check on every request', () => {
    const expectRefused = (response: Awaited<ReturnType<typeof me>>) => {
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toMatch(/^Bearer/);
      expect(unauthorizedSchema.parse(response.json()).error.code).toBe(
        'SIGN_IN_REQUIRED',
      );
    };

    it.each([
      ['GET', '/auth/me'],
      ['POST', '/auth/sign-out'],
      ['POST', '/resources'],
      ['POST', '/bookings'],
      ['GET', `/bookings/${randomUUID()}`],
      ['GET', `/bookings/${randomUUID()}/history`],
      ['POST', `/bookings/${randomUUID()}/payments`],
      ['POST', `/bookings/${randomUUID()}/confirm`],
      ['POST', `/bookings/${randomUUID()}/cancel`],
    ] as const)(
      'answers 401 without a token for %s %s',
      async (method, url) => {
        expectRefused(await app.inject({ method, url }));
      },
    );

    it.each(['Bearer', 'Bearer unknown', 'Basic abc', 'Bearer a b'])(
      'answers 401 for the header "%s"',
      async (authorization) => {
        expectRefused(
          await app.inject({
            method: 'GET',
            url: '/auth/me',
            headers: { authorization },
          }),
        );
      },
    );

    it('accepts the scheme in any letter case', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { authorization: `bearer ${await newToken()}` },
      });
      expect(response.statusCode).toBe(200);
    });

    it('leaves availability open to everyone', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/resources/${randomUUID()}/availability?from=2030-01-01T00:00:00Z&to=2030-01-02T00:00:00Z`,
      });
      // The resource does not exist, which is known only after the check.
      expect(response.statusCode).toBe(404);
    });
  });
});
