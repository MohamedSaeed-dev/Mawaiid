import {
  AuthenticationError,
  type AuthenticationRegistry,
  type SessionService,
} from '@nestjs/authentication';
import type { ExecutionContext } from '@nestjs/common';
import { BearerSessionService } from '../services/bearer-session.service';

describe('BearerSessionService', () => {
  const validate = jest.fn();
  const service = new BearerSessionService(
    { validate } as unknown as SessionService,
    { registerProvider: jest.fn() } as unknown as AuthenticationRegistry,
  );
  const user = { id: 'sara', email: 'sara@example.com', role: 'CUSTOMER' };
  const session = { id: 'hash', userId: 'sara', extra: user };

  const authenticate = (authorization?: string) =>
    service.authenticate({
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization } }),
      }),
    } as unknown as ExecutionContext);

  beforeEach(() => {
    validate.mockReset().mockResolvedValue(session);
  });

  it.each(['Bearer secret', 'bearer secret', 'Bearer  secret'])(
    'finds the user of "%s"',
    async (header) => {
      expect(await authenticate(header)).toEqual({ user, session });
      expect(validate).toHaveBeenCalledWith('secret');
    },
  );

  it.each([undefined, '', 'Basic secret', 'secret'])(
    'finds no token in "%s"',
    async (header) => {
      expect(await authenticate(header)).toBeNull();
      expect(validate).not.toHaveBeenCalled();
    },
  );

  it('refuses a token without a valid session', async () => {
    validate.mockResolvedValue(null);
    const refused = authenticate('Bearer secret');
    await expect(refused).rejects.toThrow(AuthenticationError);
    await expect(refused).rejects.toMatchObject({
      challenge: 'Bearer error="invalid_token"',
    });
  });

  it('does not treat a failing database as a wrong token', async () => {
    const error = new Error('no connection');
    validate.mockRejectedValue(error);
    await expect(authenticate('Bearer secret')).rejects.toBe(error);
  });
});
