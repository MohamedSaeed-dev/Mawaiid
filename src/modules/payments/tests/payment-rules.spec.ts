import { REPLACEABLE_STATUSES } from '../constants/payment.constants';
import { isOpen, isPaid, wasCollected } from '../rules/payment-rules';

describe('payment rules', () => {
  it.each([
    ['PENDING', true, false, false],
    ['RESERVED', true, true, false],
    ['COLLECTED', true, true, true],
    ['RELEASED', false, false, false],
    ['REFUNDED', false, false, true],
    ['FAILED', false, false, false],
  ] as const)(
    '%s: open %p, paid %p, collected %p',
    (status, open, paid, collected) => {
      expect(isOpen(status)).toBe(open);
      expect(isPaid(status)).toBe(paid);
      expect(wasCollected(status)).toBe(collected);
    },
  );

  it('never replaces a final status', () => {
    const replaced = new Set(Object.values(REPLACEABLE_STATUSES).flat());
    expect([...replaced].sort()).toEqual(['COLLECTED', 'PENDING', 'RESERVED']);
  });
});
