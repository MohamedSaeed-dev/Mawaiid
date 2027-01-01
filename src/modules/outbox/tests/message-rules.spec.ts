import { toEventMessage } from '../rules/message-rules';
import { outboxEvent } from './outbox-events';

describe('toEventMessage', () => {
  it('describes the event', () => {
    const event = outboxEvent(7);
    expect(toEventMessage(event)).toEqual({
      eventId: event.id,
      eventType: 'booking.created',
      sequence: '7',
      resourceId: event.resourceId,
      recordedAt: '2027-01-01T10:00:00.000Z',
      payload: { status: 'PENDING', expiresAt: null },
    });
  });

  it('keeps every digit of a number too large for JavaScript', () => {
    const sequence = 9_007_199_254_740_993n;
    expect(toEventMessage(outboxEvent(1, 1, { sequence })).sequence).toBe(
      '9007199254740993',
    );
  });

  it('refuses a payload that consumers could not read', () => {
    const event = outboxEvent(1, 1, { payload: { nested: { a: 1 } } });
    expect(() => toEventMessage(event)).toThrow();
  });
});
