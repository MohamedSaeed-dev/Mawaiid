import { asShown, hasLapsed, holdEnd } from '../rules/hold-rules';
import type { Booking } from '../types/booking.type';

const now = new Date('2030-01-01T10:00:00Z');
const minutesLater = (minutes: number) =>
  new Date(now.getTime() + minutes * 60 * 1000);

describe('holdEnd', () => {
  it.each([
    ['after the given minutes', 60, 15],
    ['when the booking starts, if that is sooner', 5, 5],
    ['at the same moment for both', 15, 15],
  ])('ends %s', (_name, start, end) => {
    expect(holdEnd(now, 15, minutesLater(start))).toEqual(minutesLater(end));
  });
});

describe('hasLapsed', () => {
  it.each([
    ['a hold that ends later', 'PENDING', minutesLater(1), false],
    ['a hold that ends now', 'PENDING', now, true],
    ['a hold that has ended', 'PENDING', minutesLater(-1), true],
    ['a hold without an end', 'PENDING', null, false],
    ['a confirmed booking', 'CONFIRMED', minutesLater(-1), false],
    ['a cancelled booking', 'CANCELLED', minutesLater(-1), false],
    ['a hold that is already EXPIRED', 'EXPIRED', minutesLater(-1), false],
  ] as const)('%s', (_name, status, expiresAt, lapsed) => {
    expect(hasLapsed({ status, expiresAt }, now)).toBe(lapsed);
  });
});

describe('asShown', () => {
  const hold = (expiresAt: Date) =>
    ({ id: 'id', status: 'PENDING', expiresAt }) as Booking;

  it('shows a lapsed hold as EXPIRED, without changing it', () => {
    const lapsed = hold(now);
    expect(asShown(lapsed, now)).toEqual({ ...lapsed, status: 'EXPIRED' });
    expect(lapsed.status).toBe('PENDING');
  });

  it('shows a valid hold as it is', () => {
    const valid = hold(minutesLater(1));
    expect(asShown(valid, now)).toBe(valid);
  });
});
