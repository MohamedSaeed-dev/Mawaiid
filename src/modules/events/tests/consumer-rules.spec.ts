import type { EventMessageDto } from '../dtos/event-message.dto';
import { UnreadableEventError } from '../errors/events.errors';
import { consumerRetryDelayMs, parseEvent } from '../rules/consumer-rules';

const event: EventMessageDto = {
  eventId: '0197a000-0000-7000-8000-00000000000a',
  eventType: 'booking.created',
  sequence: '1',
  resourceId: '0197a000-0000-7000-8000-00000000000b',
  recordedAt: '2027-01-01T10:00:00.000Z',
  payload: { status: 'PENDING', expiresAt: null },
};
const asValue = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('consumerRetryDelayMs', () => {
  it.each([
    [1, 1_000],
    [2, 2_000],
    [5, 16_000],
    [6, 30_000],
    [5_000, 30_000],
  ])('after %i failures is %i ms', (failures, expected) => {
    expect(consumerRetryDelayMs(failures)).toBe(expected);
  });
});

describe('parseEvent', () => {
  it('reads an event', () => {
    expect(parseEvent(asValue(event))).toEqual(event);
  });

  it.each([
    ['an empty message', null, 'empty'],
    ['text that is not JSON', Buffer.from('secret'), 'not JSON'],
    ['JSON that is not an object', asValue('secret'), 'invalid fields'],
    ['a wrong field', asValue({ ...event, sequence: 'secret' }), 'sequence'],
  ])('refuses %s without repeating it', (_name, value, reason) => {
    expect(() => parseEvent(value)).toThrow(UnreadableEventError);
    expect(() => parseEvent(value)).toThrow(reason);
    expect(() => parseEvent(value)).not.toThrow('secret');
  });
});
