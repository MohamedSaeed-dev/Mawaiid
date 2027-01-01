import type { ArgumentsHost, HttpServer } from '@nestjs/common';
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

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each<[number, BookingError]>([
    [400, new InvalidBookingTimesError('The end must be after the start')],
    [404, new ResourceNotFoundError()],
    [409, new TimeTakenError()],
    [422, new IdempotencyKeyReusedError()],
  ])('answers %i without Retry-After', (statusCode, error) => {
    filter.catch(error, host);
    expect(reply).toHaveBeenCalledWith(
      response,
      expect.objectContaining({ statusCode, message: error.message }),
      statusCode,
    );
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('answers 503 with Retry-After and hides the cause', () => {
    filter.catch(new BookingBusyError(new Error('internal detail')), host);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '3');
    expect(reply).toHaveBeenCalledWith(
      response,
      expect.objectContaining({ statusCode: 503 }),
      503,
    );
    expect(JSON.stringify(reply.mock.calls[0]![1])).not.toContain('internal');
  });
});
