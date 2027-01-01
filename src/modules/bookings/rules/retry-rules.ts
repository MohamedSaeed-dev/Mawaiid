import {
  MAX_RETRY_DELAY_MS,
  MIN_RETRY_DELAY_MS,
} from '../constants/booking.constants';

/**
 * How long to wait before trying again after a deadlock. It is random so that
 * two transactions that collided do not collide again in step.
 */
export function retryDelayMs(random: () => number = Math.random): number {
  const range = MAX_RETRY_DELAY_MS - MIN_RETRY_DELAY_MS;
  return MIN_RETRY_DELAY_MS + Math.round(random() * range);
}
