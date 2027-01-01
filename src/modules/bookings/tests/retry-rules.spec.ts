import { retryDelayMs } from '../rules/retry-rules';

describe('retryDelayMs', () => {
  it.each([
    [0, 10],
    [0.5, 55],
    [0.999999, 100],
  ])('turns the random number %d into %d ms', (random, delay) => {
    expect(retryDelayMs(() => random)).toBe(delay);
  });

  it('varies from one call to the next', () => {
    const delays = Array.from({ length: 50 }, () => retryDelayMs());
    expect(new Set(delays).size).toBeGreaterThan(1);
  });
});
