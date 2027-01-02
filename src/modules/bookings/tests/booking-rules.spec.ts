import {
  assertStartsInFuture,
  assertValidLength,
  hasEnded,
  isSameRequest,
} from '../rules/booking-rules';
import { InvalidBookingTimesError } from '../errors/booking.errors';

const at = (time: string): Date => new Date(`2030-01-01T${time}Z`);

describe('assertValidLength', () => {
  const check = (startsAt: Date, endsAt: Date) => () =>
    assertValidLength({ startsAt, endsAt });

  it('accepts one millisecond and exactly 24 hours', () => {
    expect(check(at('10:00:00.000'), at('10:00:00.001'))).not.toThrow();
    expect(
      check(at('10:00:00'), new Date('2030-01-02T10:00:00Z')),
    ).not.toThrow();
  });

  it.each([
    ['a zero length', at('10:00:00'), at('10:00:00')],
    ['an end before the start', at('11:00:00'), at('10:00:00')],
    ['an invalid start', new Date('x'), at('10:00:00')],
    ['an invalid end', at('10:00:00'), new Date('x')],
    [
      'more than 24 hours',
      at('10:00:00'),
      new Date('2030-01-02T10:00:00.001Z'),
    ],
  ])('rejects %s', (_name, startsAt, endsAt) => {
    expect(check(startsAt, endsAt)).toThrow(InvalidBookingTimesError);
  });
});

describe('assertStartsInFuture', () => {
  const now = at('10:00:00.000');

  it('accepts a later start', () => {
    expect(() => assertStartsInFuture(at('10:00:00.001'), now)).not.toThrow();
  });

  it.each([
    ['the current time', now],
    ['the past', at('09:59:59.999')],
  ])('rejects %s', (_name, startsAt) => {
    expect(() => assertStartsInFuture(startsAt, now)).toThrow(
      InvalidBookingTimesError,
    );
  });
});

describe('isSameRequest', () => {
  const booking = {
    resourceId: '0197a000-0000-7000-8000-00000000000a',
    startsAt: at('10:00:00'),
    endsAt: at('11:00:00'),
  };
  const request = { ...booking, userId: 'user', idempotencyKey: 'key' };

  it('matches the same resource and times', () => {
    expect(isSameRequest(booking, request)).toBe(true);
  });

  it('ignores the case of the resource id', () => {
    const resourceId = booking.resourceId.toUpperCase();
    expect(isSameRequest(booking, { ...request, resourceId })).toBe(true);
  });

  it.each([
    ['resource', { resourceId: '0197a000-0000-7000-8000-00000000000b' }],
    ['start', { startsAt: at('10:00:01') }],
    ['end', { endsAt: at('11:00:01') }],
  ])('notices a different %s', (_name, change) => {
    expect(isSameRequest(booking, { ...request, ...change })).toBe(false);
  });
});

describe('hasEnded', () => {
  it.each([
    ['PENDING', false],
    ['CONFIRMED', false],
    ['CANCELLED', true],
    ['EXPIRED', true],
  ] as const)('%s: %p', (status, ended) => {
    expect(hasEnded({ status })).toBe(ended);
  });
});
