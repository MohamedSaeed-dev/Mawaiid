import crypto, { createHash } from 'node:crypto';
import type {
  AuthenticationStorage,
  SessionRecord,
} from '@nestjs/authentication';

// The package makes the tokens. These tests notice if a new version of it makes
// them in another way.
describe('session token', () => {
  const randomBytes = jest.spyOn(crypto, 'randomBytes');
  const saved: SessionRecord[] = [];
  const storage = {
    sessions: {
      createSession: (session: SessionRecord) => {
        saved.push(session);
        return Promise.resolve();
      },
    },
  } as unknown as AuthenticationStorage;

  const issue = async () => {
    // Loaded here, so that it gets the function that is watched above.
    const { SessionService } = await import('@nestjs/authentication');
    return new SessionService(storage).create('user');
  };

  beforeEach(() => {
    randomBytes.mockClear();
    saved.length = 0;
  });

  afterAll(() => {
    randomBytes.mockRestore();
  });

  it('is 256 bits from the cryptographic random generator, and nothing else', async () => {
    const { token } = await issue();
    expect(randomBytes.mock.calls).toEqual([[32]]);
    const bytes = randomBytes.mock.results[0]!.value as unknown as Buffer;
    expect(bytes).toHaveLength(32);
    expect(token).toBe(bytes.toString('base64url'));
  });

  it('is saved only as its SHA-256 hash', async () => {
    const { token } = await issue();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.id).toBe(
      createHash('sha256').update(token).digest('base64url'),
    );
    expect(JSON.stringify(saved)).not.toContain(token);
  });
});
