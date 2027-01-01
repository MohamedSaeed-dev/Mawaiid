import {
  eventMessageSchema,
  type EventMessageDto,
} from '../../events/dtos/event-message.dto';
import type { OutboxEvent } from '../types/outbox-event.type';

/** Throws if the event does not have the format that consumers expect. */
export function toEventMessage(event: OutboxEvent): EventMessageDto {
  return eventMessageSchema.parse({
    eventId: event.id,
    eventType: event.eventType,
    sequence: String(event.sequence),
    resourceId: event.resourceId,
    recordedAt: event.createdAt.toISOString(),
    payload: event.payload,
  });
}
