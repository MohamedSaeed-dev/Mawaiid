import { Injectable } from '@nestjs/common';
import {
  databaseErrorCode,
  violatesConstraint,
} from '../../../core/database/database-error';
import { DatabaseErrorCode } from '../../../core/database/enums/database-error-code.enum';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import { Secrets } from '../../../core/secrets/secrets';
import { OutboxService } from '../../outbox/services/outbox.service';
import {
  assertStartsInFuture,
  assertValidLength,
  isSameRequest,
} from '../rules/booking-rules';
import {
  BookingBusyError,
  IdempotencyKeyReusedError,
  ResourceNotFoundError,
  TimeTakenError,
} from '../errors/booking.errors';
import {
  IDEMPOTENCY_KEY_CONSTRAINT,
  LOCK_TIMEOUT_MS,
  MAX_DEADLOCK_RETRIES,
  NO_OVERLAP_CONSTRAINT,
} from '../constants/booking.constants';
import { BookingEventType } from '../enums/booking-event-type.enum';
import type { BookingRequest } from '../interfaces/booking-request.interface';
import type { BookingResult } from '../interfaces/booking-result.interface';
import type { Booking } from '../types/booking.type';

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly secrets: Secrets,
  ) {}

  /** Holds the time for the client, or returns the booking it already made. */
  async create(request: BookingRequest): Promise<BookingResult> {
    assertValidLength(request);

    for (let retries = 0; ; retries++) {
      try {
        return await this.prisma.client.transaction((tx) =>
          this.createInTransaction(tx, request),
        );
      } catch (error) {
        const code = databaseErrorCode(error);
        if (code === DatabaseErrorCode.DeadlockDetected) {
          if (retries < MAX_DEADLOCK_RETRIES) continue;
          throw new BookingBusyError(error);
        }
        if (code === DatabaseErrorCode.LockNotAvailable) {
          throw new BookingBusyError(error);
        }
        if (violatesConstraint(error, NO_OVERLAP_CONSTRAINT)) {
          throw new TimeTakenError(request);
        }
        // The lock makes requests for one resource take turns, so this is a
        // simultaneous request that used the key on another resource.
        if (violatesConstraint(error, IDEMPOTENCY_KEY_CONSTRAINT)) {
          throw new IdempotencyKeyReusedError(request.idempotencyKey);
        }
        throw error;
      }
    }
  }

  private async createInTransaction(
    tx: PrismaTransaction,
    request: BookingRequest,
  ): Promise<BookingResult> {
    await this.lockResource(tx, request.resourceId);

    // Before the overlap check, or a retry would conflict with its own booking.
    const original = await tx.orm.public.Booking.where({
      idempotencyKey: request.idempotencyKey,
    }).first();
    if (original) {
      if (!isSameRequest(original, request)) {
        throw new IdempotencyKeyReusedError(request.idempotencyKey);
      }
      return { booking: original, created: false };
    }

    const now = await this.currentTime(tx);
    assertStartsInFuture(request.startsAt, now);
    await this.releaseExpiredHolds(tx, request, now);

    const booking = await tx.orm.public.Booking.create({
      resourceId: request.resourceId,
      startsAt: request.startsAt,
      endsAt: request.endsAt,
      idempotencyKey: request.idempotencyKey,
      expiresAt: new Date(
        now.getTime() + this.secrets.bookingHoldMinutes * 60 * 1000,
      ),
    });
    await this.recordEvent(tx, BookingEventType.Created, booking);
    return { booking, created: true };
  }

  /**
   * Makes requests for one resource take turns until the transaction ends.
   * Everything that changes a booking must take this lock first.
   */
  private async lockResource(tx: PrismaTransaction, id: string): Promise<void> {
    await tx.query(
      tx.raw
        .sql`SELECT set_config('lock_timeout', ${String(LOCK_TIMEOUT_MS)}, true) AS value`
        .returnsRow({ value: 'pg/text@1' })
        .build(),
    );
    const resource = await tx.orm.public.Resource.where({ id })
      .forNoKeyUpdate()
      .first();
    if (!resource) throw new ResourceNotFoundError(id);
  }

  /**
   * The database's clock, so that every application server agrees. Unlike
   * now(), clock_timestamp() includes the time spent waiting for the lock.
   */
  private async currentTime(tx: PrismaTransaction): Promise<Date> {
    const [row] = await tx.query(
      tx.raw.sql`SELECT clock_timestamp()::timestamptz(3) AS now`
        .returnsRow({ now: 'pg/timestamptz-date@1' })
        .build(),
    );
    return row!.now;
  }

  /** Frees the requested time from holds that were not paid in time. */
  private async releaseExpiredHolds(
    tx: PrismaTransaction,
    { resourceId, startsAt, endsAt }: BookingRequest,
    now: Date,
  ): Promise<void> {
    const released = await tx.orm.public.Booking.where({
      resourceId,
      status: 'PENDING',
    })
      .where((booking) => booking.expiresAt.lte(now))
      .where((booking) => booking.startsAt.lt(endsAt))
      .where((booking) => booking.endsAt.gt(startsAt))
      .updateAll({ status: 'EXPIRED' });
    for (const booking of released) {
      await this.recordEvent(tx, BookingEventType.Expired, booking);
    }
  }

  private async recordEvent(
    tx: PrismaTransaction,
    eventType: BookingEventType,
    booking: Booking,
  ): Promise<void> {
    await this.outbox.record(tx, {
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
