import { Injectable } from '@nestjs/common';
import { isInvalidData } from '../../../core/database/database-error';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { EventMessageDto } from '../../events/dtos/event-message.dto';
import { UnreadableEventError } from '../../events/errors/events.errors';
import { bookingEventPayloadSchema } from '../dtos/booking-event-payload.dto';

/** Keeps one row for each event of a booking. */
@Injectable()
export class BookingHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Saves the event. One that was already saved changes nothing. */
  async record(event: EventMessageDto): Promise<void> {
    const payload = bookingEventPayloadSchema.safeParse(event.payload);
    if (!payload.success) {
      throw new UnreadableEventError('it does not name its booking');
    }
    try {
      await this.prisma.client.orm.public.BookingHistory.createAndCount(
        [
          {
            eventId: event.eventId,
            bookingId: payload.data.bookingId,
            eventType: event.eventType,
            sequence: BigInt(event.sequence),
            recordedAt: new Date(event.recordedAt),
          },
        ],
        { onConflict: 'skip', conflictOn: ['eventId'] },
      );
    } catch (error) {
      if (!isInvalidData(error)) throw error;
      throw new UnreadableEventError('the database cannot hold it', error);
    }
  }
}
