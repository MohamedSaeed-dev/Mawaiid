/** Doubles the delay each time after the first, up to the limit. */
export const growingDelay = (
  times: number,
  first: number,
  limit: number,
): number => Math.min(first * 2 ** (times - 1), limit);
