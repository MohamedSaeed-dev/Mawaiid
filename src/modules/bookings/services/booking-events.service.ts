import { Injectable } from '@nestjs/common';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import { OutboxService } from '../../outbox/services/outbox.service';
import type { BookingEventType } from '../enums/booking-event-type.enum';
import type { Booking } from '../types/booking.type';

/** Records what happened to a booking. */
@Injectable()
export class BookingEventsService {
  constructor(private readonly outbox: OutboxService) {}

  /** Call it while the resource is locked, so that its events are in order. */
  async record(
    tx: PrismaTransaction,
    eventType: BookingEventType,
    booking: Booking,
  ): Promise<void> {
    await this.outbox.record(tx, {
      resourceId: booking.resourceId,
      aggregateType: 'booking',
      aggregateId: booking.id,
      eventType,
      payload: {
        bookingId: booking.id,
        resourceId: booking.resourceId,
        startsAt: booking.startsAt.toISOString(),
        endsAt: booking.endsAt.toISOString(),
        status: booking.status,
        expiresAt: booking.expiresAt?.toISOString() ?? null,
      },
    });
  }
}
