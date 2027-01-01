import {
  MAX_FAILURE_PAUSE_MS,
  MAX_REFUSAL_DELAY_MS,
  MIN_FAILURE_PAUSE_MS,
  MIN_REFUSAL_DELAY_MS,
} from '../constants/outbox.constants';

/** Doubles the delay each time after the first, up to the limit. */
const growingDelay = (times: number, first: number, limit: number): number =>
  Math.min(first * 2 ** (times - 1), limit);

/** How long an event waits after Kafka has refused it this many times. */
export function refusalDelayMs(attempts: number): number {
  return growingDelay(attempts, MIN_REFUSAL_DELAY_MS, MAX_REFUSAL_DELAY_MS);
}

/** How long the publisher pauses after this many failed rounds in a row. */
export function failurePauseMs(failures: number): number {
  return growingDelay(failures, MIN_FAILURE_PAUSE_MS, MAX_FAILURE_PAUSE_MS);
}
