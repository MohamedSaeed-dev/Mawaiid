import { createBookingSchema } from '../dtos/create-booking.dto';
import { bookingHeadersSchema } from '../dtos/booking-headers.dto';

describe('createBookingSchema', () => {
  const body = {
    resourceId: '0197a000-0000-7000-8000-00000000000a',
    startsAt: '2030-01-01T10:00:00+03:00',
    endsAt: '2030-01-01T08:00:00Z',
  };

  it('turns times with any offset into dates', () => {
    expect(createBookingSchema.parse(body)).toEqual({
      resourceId: body.resourceId,
      startsAt: new Date('2030-01-01T07:00:00Z'),
      endsAt: new Date('2030-01-01T08:00:00Z'),
    });
  });

  it.each([
    ['a time without an offset', { startsAt: '2030-01-01T10:00:00' }],
    ['a date without a time', { startsAt: '2030-01-01' }],
    ['a date that does not exist', { startsAt: '2030-02-30T10:00:00Z' }],
    ['a number as a time', { endsAt: 1893456000000 }],
    ['a missing time', { endsAt: undefined }],
    ['a resource id that is not a UUID', { resourceId: '42' }],
    ['an unknown field', { status: 'CONFIRMED' }],
  ])('rejects %s', (_name, change) => {
    expect(createBookingSchema.safeParse({ ...body, ...change }).success).toBe(
      false,
    );
  });
});

describe('bookingHeadersSchema', () => {
  it('keeps only the idempotency key', () => {
    const key = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
    expect(
      bookingHeadersSchema.parse({ 'idempotency-key': key, host: 'localhost' }),
    ).toEqual({ 'idempotency-key': key });
  });

  it.each([undefined, '', 'order-1'])('rejects the key %p', (key) => {
    expect(
      bookingHeadersSchema.safeParse({ 'idempotency-key': key }).success,
    ).toBe(false);
  });
});
