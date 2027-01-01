import {
  MAX_CONSUMER_RETRY_DELAY_MS,
  MIN_CONSUMER_RETRY_DELAY_MS,
} from '../constants/events.constants';
import {
  eventMessageSchema,
  type EventMessageDto,
} from '../dtos/event-message.dto';
import { UnreadableEventError } from '../errors/events.errors';

/** How long to wait after this many failures in a row. It doubles each time. */
export function consumerRetryDelayMs(failures: number): number {
  return Math.min(
    MIN_CONSUMER_RETRY_DELAY_MS * 2 ** (failures - 1),
    MAX_CONSUMER_RETRY_DELAY_MS,
  );
}

/** Reads the value of a Kafka message. The errors never repeat its content. */
export function parseEvent(value: Buffer | null): EventMessageDto {
  if (!value) throw new UnreadableEventError('it is empty');
  let json: unknown;
  try {
    json = JSON.parse(value.toString());
  } catch {
    throw new UnreadableEventError('it is not JSON');
  }
  const result = eventMessageSchema.safeParse(json);
  if (!result.success) {
    const fields = result.error.issues.map(({ path }) => path.join('.'));
    throw new UnreadableEventError(`invalid fields: ${fields.join(', ')}`);
  }
  return result.data;
}
