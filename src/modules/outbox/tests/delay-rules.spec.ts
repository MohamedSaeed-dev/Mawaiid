import { failurePauseMs, refusalDelayMs } from '../rules/delay-rules';

describe('refusalDelayMs', () => {
  it.each([
    [1, 10],
    [2, 20],
    [5, 160],
    [9, 2560],
    [10, 3600],
    [5000, 3600],
  ])('after %d refusals waits %d seconds', (attempts, seconds) => {
    expect(refusalDelayMs(attempts)).toBe(seconds * 1000);
  });
});

describe('failurePauseMs', () => {
  it.each([
    [1, 1],
    [2, 2],
    [5, 16],
    [6, 30],
    [5000, 30],
  ])('after %d failures pauses %d seconds', (failures, seconds) => {
    expect(failurePauseMs(failures)).toBe(seconds * 1000);
  });
});
