import type { PaymentStatus } from '../../payments/types/payment-status.type';
import { nextPaymentCheck } from '../rules/payment-check-rules';
import type { Booking } from '../types/booking.type';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = new Date('2030-01-10T10:00:00Z');
const fromNow = (ms: number): Date => new Date(now.getTime() + ms);

describe('nextPaymentCheck', () => {
  const check = (
    bookingStatus: Booking['status'],
    paymentStatus: PaymentStatus,
    {
      attempts = 0,
      startsIn = DAY,
      changedAgo = MINUTE,
      needsPerson = false,
    } = {},
  ) =>
    nextPaymentCheck(
      {
        status: bookingStatus,
        startsAt: fromNow(startsIn),
        updatedAt: fromNow(-changedAgo),
      },
      { status: paymentStatus, checkAttempts: attempts },
      now,
      needsPerson,
    );

  it.each(['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED'] as const)(
    'stops once the payment is final, when the booking is %s',
    (booking) => {
      for (const status of ['RELEASED', 'REFUNDED', 'FAILED'] as const) {
        expect(check(booking, status)).toEqual({ delayMs: null, attempts: 0 });
      }
    },
  );

  it.each(['PENDING', 'RESERVED', 'COLLECTED'] as const)(
    'checks a hold every minute while its payment is %s, however often',
    (status) => {
      expect(check('PENDING', status, { attempts: 9 })).toEqual({
        delayMs: MINUTE,
        attempts: 0,
      });
    },
  );

  it.each([
    ['CONFIRMED', 'RESERVED'],
    ['CANCELLED', 'RESERVED'],
    ['CANCELLED', 'COLLECTED'],
    ['EXPIRED', 'RESERVED'],
    ['EXPIRED', 'COLLECTED'],
  ] as const)(
    'waits longer each time, up to an hour, while %s and %s',
    (booking, payment) => {
      const delays = [0, 1, 2, 5, 6, 5_000].map((attempts) => {
        const next = check(booking, payment, {
          attempts,
          changedAgo: 30 * DAY,
        });
        expect(next.attempts).toBe(attempts + 1);
        return next.delayMs! / MINUTE;
      });
      expect(delays).toEqual([1, 2, 4, 32, 60, 60]);
    },
  );

  it.each([
    ['PENDING', 'RESERVED'],
    ['CONFIRMED', 'RESERVED'],
    ['CONFIRMED', 'COLLECTED'],
    ['CANCELLED', 'COLLECTED'],
    ['EXPIRED', 'RESERVED'],
  ] as const)(
    'checks once a day when only a person can settle it, while %s and %s',
    (booking, payment) => {
      expect(
        check(booking, payment, {
          attempts: 3,
          startsIn: -DAY,
          needsPerson: true,
        }),
      ).toEqual({ delayMs: DAY, attempts: 0 });
    },
  );

  it('has nothing left for a person once the payment is final', () => {
    expect(
      check('CONFIRMED', 'REFUNDED', { needsPerson: true }).delayMs,
    ).toBeNull();
  });

  it('checks a collected payment once a day until the booking starts', () => {
    expect(check('CONFIRMED', 'COLLECTED', { startsIn: 1 }).delayMs).toBe(DAY);
    expect(check('CONFIRMED', 'COLLECTED', { startsIn: 0 }).delayMs).toBeNull();
  });

  it.each(['CANCELLED', 'EXPIRED'] as const)(
    'looks for a late payment every hour, then every day, for 7 days after a booking is %s',
    (booking) => {
      const delayAfter = (changedAgo: number) =>
        check(booking, 'PENDING', { changedAgo }).delayMs;
      expect(delayAfter(0)).toBe(HOUR);
      expect(delayAfter(DAY - 1)).toBe(HOUR);
      expect(delayAfter(DAY)).toBe(DAY);
      expect(delayAfter(7 * DAY - 1)).toBe(DAY);
      expect(delayAfter(7 * DAY)).toBeNull();
    },
  );
});
