import { REPLACEABLE_STATUSES } from '../constants/payment.constants';
import { isOpen, isPaid } from '../rules/payment-rules';

describe('payment rules', () => {
  it.each([
    ['PENDING', true, false],
    ['RESERVED', true, true],
    ['COLLECTED', true, true],
    ['RELEASED', false, false],
    ['REFUNDED', false, false],
    ['FAILED', false, false],
  ] as const)('%s: open %p, paid %p', (status, open, paid) => {
    expect(isOpen(status)).toBe(open);
    expect(isPaid(status)).toBe(paid);
  });

  it('never replaces a final status', () => {
    const replaced = new Set(Object.values(REPLACEABLE_STATUSES).flat());
    expect([...replaced].sort()).toEqual(['COLLECTED', 'PENDING', 'RESERVED']);
  });
});
