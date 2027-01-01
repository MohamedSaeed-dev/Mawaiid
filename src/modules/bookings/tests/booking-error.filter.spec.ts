import type { ArgumentsHost, HttpServer } from '@nestjs/common';
import { errorEnvelopeSchema } from '../../../common/dtos/error-envelope.dto';
import {
  BookingBusyError,
  IdempotencyKeyReusedError,
  InvalidBookingTimesError,
  ResourceNotFoundError,
  TimeTakenError,
  type BookingError,
} from '../errors/booking.errors';
import { BookingErrorFilter } from '../filters/booking-error.filter';

describe('BookingErrorFilter', () => {
  const reply = jest.fn();
  const setHeader = jest.fn();
  const response = { setHeader };
  const filter = new BookingErrorFilter({
    reply,
    isHeadersSent: () => false,
  } as unknown as HttpServer);
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
    getArgByIndex: () => response,
  } as unknown as ArgumentsHost;
  const request = {
    resourceId: '0197a000-0000-7000-8000-00000000000a',
    idempotencyKey: '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90',
    startsAt: new Date('2030-01-01T10:00:00Z'),
    endsAt: new Date('2030-01-01T11:00:00Z'),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each<[number, string, BookingError, object]>([
    [
      400,
      'INVALID_REQUEST',
      new InvalidBookingTimesError('endsAt', 'Too early'),
      { fields: [{ field: 'endsAt', message: 'Too early' }] },
    ],
    [
      404,
      'NOT_FOUND',
      new ResourceNotFoundError(request.resourceId),
      { type: 'resource', id: request.resourceId },
    ],
    [
      409,
      'TIME_TAKEN',
      new TimeTakenError(request),
      {
        resourceId: request.resourceId,
        startsAt: '2030-01-01T10:00:00.000Z',
        endsAt: '2030-01-01T11:00:00.000Z',
      },
    ],
    [
      422,
      'IDEMPOTENCY_KEY_REUSED',
      new IdempotencyKeyReusedError(request.idempotencyKey),
      { idempotencyKey: request.idempotencyKey },
    ],
    [
      503,
      'BUSY',
      new BookingBusyError(new Error('internal detail')),
      { retryAfterSeconds: 3 },
    ],
  ])('answers %i with %s', (statusCode, code, error, details) => {
    filter.catch(error, host);

    const [, body, status] = reply.mock.calls[0]!;
    expect(status).toBe(statusCode);
    expect(errorEnvelopeSchema.parse(body)).toEqual({
      success: false,
      statusCode,
      error: { code, message: expect.any(String), details },
    });
    expect(JSON.stringify(body)).not.toContain('internal detail');
    expect(setHeader.mock.calls).toEqual(
      statusCode === 503 ? [['Retry-After', '3']] : [],
    );
  });
});
