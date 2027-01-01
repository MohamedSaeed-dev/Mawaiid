import type { OutboxEvent } from '../types/outbox-event.type';

const id = (number: number): string =>
  `0197a000-0000-7000-8000-${String(number).padStart(12, '0')}`;

/** A recorded event with this number, for the resource with that number. */
export function outboxEvent(
  sequence: number,
  resource = 1,
  change: Partial<OutboxEvent> = {},
): OutboxEvent {
  return {
    id: id(sequence),
    sequence: BigInt(sequence),
    resourceId: id(1000 + resource),
    aggregateType: 'booking',
    aggregateId: id(2000),
    eventType: 'booking.created',
    payload: { status: 'PENDING', expiresAt: null },
    published: false,
    publishedAt: null,
    attempts: 0,
    nextAttemptAt: null,
    createdAt: new Date('2027-01-01T10:00:00.000Z'),
    ...change,
  };
}
