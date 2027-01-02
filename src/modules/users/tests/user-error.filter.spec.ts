import type { ArgumentsHost, HttpServer } from '@nestjs/common';
import { errorEnvelopeSchema } from '../../../common/dtos/error-envelope.dto';
import {
  EmailTakenError,
  SignInFailedError,
  type UserError,
} from '../errors/user.errors';
import { UserErrorFilter } from '../filters/user-error.filter';

describe('UserErrorFilter', () => {
  const reply = jest.fn();
  const filter = new UserErrorFilter({
    reply,
    isHeadersSent: () => false,
  } as unknown as HttpServer);
  const host = { getArgByIndex: () => ({}) } as unknown as ArgumentsHost;
  const email = 'sara@example.com';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each<[number, string, UserError, object | null]>([
    [409, 'EMAIL_TAKEN', new EmailTakenError(email), { email }],
    [401, 'SIGN_IN_FAILED', new SignInFailedError(), null],
  ])('answers %i with %s', (statusCode, code, error, details) => {
    filter.catch(error, host);

    const [, body, status] = reply.mock.calls[0]!;
    expect(status).toBe(statusCode);
    expect(errorEnvelopeSchema.parse(body)).toEqual({
      success: false,
      statusCode,
      error: { code, message: expect.any(String), details },
    });
  });
});
