import { PaymentMismatch } from '../enums/payment-mismatch.enum';
import { findMismatch, nextDailyCheck } from '../rules/mismatch-rules';

const price = { amountMinor: 10000, currency: 'SAR' };

describe('findMismatch', () => {
  it.each([
    ['RESERVED', 'RESERVED', 'CONFIRMED', null],
    ['RESERVED', 'COLLECTED', 'CONFIRMED', null],
    ['COLLECTED', 'COLLECTED', 'CONFIRMED', null],
    // The money can no longer be collected, which has a rule of its own.
    ['RESERVED', 'RELEASED', 'CONFIRMED', null],
    ['RESERVED', 'FAILED', 'CONFIRMED', null],
    ['RESERVED', 'REFUNDED', 'CONFIRMED', PaymentMismatch.RefundedOutside],
    ['COLLECTED', 'REFUNDED', 'CONFIRMED', PaymentMismatch.RefundedOutside],
    // An ended booking is owed its money, so a refund is what we want.
    ['COLLECTED', 'REFUNDED', 'CANCELLED', null],
    ['RESERVED', 'RELEASED', 'EXPIRED', null],
    ['RESERVED', 'PENDING', 'CONFIRMED', PaymentMismatch.ContradictsSaved],
    ['COLLECTED', 'RESERVED', 'CONFIRMED', PaymentMismatch.ContradictsSaved],
    ['COLLECTED', 'RELEASED', 'CANCELLED', PaymentMismatch.ContradictsSaved],
    ['COLLECTED', 'FAILED', 'CONFIRMED', PaymentMismatch.ContradictsSaved],
  ] as const)(
    'saved %s, gateway %s, booking %s: %p',
    (saved, answered, booking, mismatch) => {
      expect(
        findMismatch(
          { status: saved, ...price },
          { status: answered, ...price },
          booking,
        ),
      ).toBe(mismatch);
    },
  );

  it.each([
    ['amount', { amountMinor: 9999, currency: 'SAR' }],
    ['currency', { amountMinor: 10000, currency: 'USD' }],
  ])('finds another %s', (_name, other) => {
    expect(
      findMismatch(
        { status: 'COLLECTED', ...price },
        { status: 'COLLECTED', ...other },
        'CONFIRMED',
      ),
    ).toBe(PaymentMismatch.OtherAmount);
  });

  it('finds a paid payment that the gateway does not know', () => {
    expect(
      findMismatch({ status: 'RESERVED', ...price }, null, 'CANCELLED'),
    ).toBe(PaymentMismatch.Unknown);
  });

  it('finds nothing wrong with a payment that we saved as unpaid', () => {
    const payment = { status: 'PENDING', ...price } as const;
    expect(findMismatch(payment, null, 'PENDING')).toBeNull();
    expect(
      findMismatch(payment, { status: 'RESERVED', ...price }, 'PENDING'),
    ).toBeNull();
  });
});

describe('nextDailyCheck', () => {
  const now = new Date('2030-01-01T10:00:00Z');

  it.each([
    ['in a day', '2030-01-03T10:00:00Z', new Date('2030-01-02T10:00:00Z')],
    [
      'never, once the booking has started by then',
      '2030-01-02T10:00:00Z',
      null,
    ],
    ['never, after the start', '2030-01-01T09:00:00Z', null],
  ])('%s', (_name, startsAt, next) => {
    expect(nextDailyCheck(now, { startsAt: new Date(startsAt) })).toEqual(next);
  });
});
