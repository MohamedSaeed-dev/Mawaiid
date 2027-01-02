import {
  type ArgumentsHost,
  ForbiddenException,
  type HttpServer,
  UnauthorizedException,
} from '@nestjs/common';
import { errorEnvelopeSchema } from '../dtos/error-envelope.dto';
import { ErrorEnvelopeFilter } from '../filters/error-envelope.filter';

describe('ErrorEnvelopeFilter', () => {
  const reply = jest.fn();
  const filter = new ErrorEnvelopeFilter({
    reply,
    isHeadersSent: () => false,
  } as unknown as HttpServer);
  const host = { getArgByIndex: () => ({}) } as unknown as ArgumentsHost;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    [401, 'SIGN_IN_REQUIRED', new UnauthorizedException('internal detail')],
    [403, 'NOT_ALLOWED', new ForbiddenException('internal detail')],
  ])('answers %i with %s and no cause', (statusCode, code, error) => {
    filter.catch(error, host);

    const [, body, status] = reply.mock.calls[0]!;
    expect(status).toBe(statusCode);
    expect(errorEnvelopeSchema.parse(body)).toEqual({
      success: false,
      statusCode,
      error: { code, message: expect.any(String), details: null },
    });
    expect(JSON.stringify(body)).not.toContain('internal detail');
  });
});
