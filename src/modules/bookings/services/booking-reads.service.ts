import { Injectable } from '@nestjs/common';
import { databaseTime } from '../../../core/database/database-time';
import { PrismaService } from '../../../core/database/services/prisma.service';
import {
  BookingNotFoundError,
  ResourceNotFoundError,
} from '../errors/booking.errors';
import type { BookingHistoryEvent } from '../interfaces/booking-history-event.interface';
import type { BookingTimes } from '../interfaces/booking-times.interface';
import { asShown, hasLapsed } from '../rules/hold-rules';
import type { Booking } from '../types/booking.type';

/**
 * Answers questions about bookings without changing or locking anything.
 *
 * The time is read before the bookings. A hold that had lapsed by then can no
 * longer be confirmed, so it is never shown as expired by mistake.
 */
@Injectable()
export class BookingReadsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Finds a booking of the user. Anyone else's looks like one that is missing. */
  async find(id: string, userId: string): Promise<Booking> {
    const now = await databaseTime(this.prisma.client);
    const booking = await this.prisma.client.orm.public.Booking.where({
      id,
      userId,
    }).first();
    if (!booking) throw new BookingNotFoundError(id);
    return asShown(booking, now);
  }

  /**
   * What happened to a booking of the user, in order. Events arrive through
   * Kafka, so the newest can be missing for a moment, and the list can even be
   * empty.
   */
  async findHistory(
    bookingId: string,
    userId: string,
  ): Promise<BookingHistoryEvent[]> {
    const { orm } = this.prisma.client;
    const booking = await orm.public.Booking.where({
      id: bookingId,
      userId,
    })
      .select('id')
      .first();
    if (!booking) throw new BookingNotFoundError(bookingId);

    // recordedAt can disagree with the real order, and sequence cannot.
    const events = await orm.public.BookingHistory.where({ bookingId })
      .orderBy((event) => event.sequence.asc())
      .all();
    return events.map(({ eventType, recordedAt }) => ({
      type: eventType,
      recordedAt,
    }));
  }

  /**
   * The times in the window that cannot be booked, in order. A booking that
   * crosses the edge of the window is returned with its full times.
   */
  async findBusyTimes(
    resourceId: string,
    from: Date,
    to: Date,
  ): Promise<BookingTimes[]> {
    const { orm } = this.prisma.client;
    const resource = await orm.public.Resource.where({
      id: resourceId,
    }).first();
    if (!resource) throw new ResourceNotFoundError(resourceId);

    const now = await databaseTime(this.prisma.client);
    const bookings = await orm.public.Booking.where({ resourceId })
      .where((booking) => booking.status.in(['PENDING', 'CONFIRMED']))
      .where((booking) => booking.startsAt.lt(to))
      .where((booking) => booking.endsAt.gt(from))
      .orderBy((booking) => booking.startsAt.asc())
      .all();
    return bookings
      .filter((booking) => !hasLapsed(booking, now))
      .map(({ startsAt, endsAt }) => ({ startsAt, endsAt }));
  }
}
