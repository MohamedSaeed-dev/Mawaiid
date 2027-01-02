import { growingDelay } from '../rules/growing-delay';

describe('growingDelay', () => {
  it('doubles the delay each time, up to the limit', () => {
    const delays = [1, 2, 3, 4, 5].map((times) => growingDelay(times, 10, 60));
    expect(delays).toEqual([10, 20, 40, 60, 60]);
  });

  it('stays at the limit however often it is repeated', () => {
    expect(growingDelay(5_000, 10, 60)).toBe(60);
  });
});
