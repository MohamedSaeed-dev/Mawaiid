import type { EventMessageDto } from '../dtos/event-message.dto';

/**
 * Handles one event. It must accept the same event more than once. If it throws
 * UnreadableEventError the event is skipped, and after any other error the same
 * event is tried again.
 */
export type EventHandler = (event: EventMessageDto) => Promise<void>;
