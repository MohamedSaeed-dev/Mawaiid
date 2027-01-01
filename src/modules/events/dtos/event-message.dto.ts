import { z } from 'zod';

/** The value of an event's message in Kafka, which is sent as JSON. */
export const eventMessageSchema = z.object({
  /** The same each time the event is sent, so that repeats can be recognised. */
  eventId: z.uuid(),
  eventType: z.string(),
  /**
   * The order of the events of one resource. It is text, because a database
   * number can be larger than JavaScript holds exactly.
   */
  sequence: z.string().regex(/^\d+$/),
  resourceId: z.uuid(),
  recordedAt: z.iso.datetime(),
  payload: z.record(z.string(), z.string().nullable()),
});

export type EventMessageDto = z.output<typeof eventMessageSchema>;
