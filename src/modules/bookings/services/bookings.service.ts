import { Injectable } from '@nestjs/common';
import { violatesConstraint } from '../../../core/database/database-error';
import { databaseTime } from '../../../core/database/database-time';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import { Secrets } from '../../../core/secrets/secrets';
import {
  assertStartsInFuture,
  assertValidLength,
  isSameRequest,
} from '../rules/booking-rules';
import { asShown, holdEnd } from '../rules/hold-rules';
import {
  IdempotencyKeyReusedError,
  TimeTakenError,
} from '../errors/booking.errors';
import {
  IDEMPOTENCY_KEY_CONSTRAINT,
  NO_OVERLAP_CONSTRAINT,
} from '../constants/booking.constants';
import { BookingEventType } from '../enums/booking-event-type.enum';
import type { BookingRequest } from '../interfaces/booking-request.interface';
import type { BookingResult } from '../interfaces/booking-result.interface';
import { BookingEventsService } from './booking-events.service';
import { HoldExpiryService } from './hold-expiry.service';
import { ResourceTransactionService } from './resource-transaction.service';

@Injectable()
export class BookingsService {
  constructor(
    private readonly transactions: ResourceTransactionService,
    private readonly events: BookingEventsService,
    private readonly holdExpiry: HoldExpiryService,
    private readonly secrets: Secrets,
  ) {}

  /** Holds the time for the client, or returns the booking it already made. */
  async create(request: BookingRequest): Promise<BookingResult> {
    assertValidLength(request);

    try {
      return await this.transactions.run(request.resourceId, (tx) =>
        this.createInTransaction(tx, request),
      );
    } catch (error) {
      if (violatesConstraint(error, NO_OVERLAP_CONSTRAINT)) {
        throw new TimeTakenError(request);
      }
      // The lock makes requests for one resource take turns, so this is a
      // simultaneous request of the same user, with the key on another resource.
      if (violatesConstraint(error, IDEMPOTENCY_KEY_CONSTRAINT)) {
        throw new IdempotencyKeyReusedError(request.idempotencyKey);
      }
      throw error;
    }
  }

  private async createInTransaction(
    tx: PrismaTransaction,
    request: BookingRequest,
  ): Promise<BookingResult> {
    const now = await databaseTime(tx);
    // Before the overlap check, or a retry would conflict with its own booking.
    // The key counts only for its user, who must never receive the booking of
    // someone else with the same key.
    const original = await tx.orm.public.Booking.where({
      userId: request.userId,
      idempotencyKey: request.idempotencyKey,
    }).first();
    if (original) {
      if (!isSameRequest(original, request)) {
        throw new IdempotencyKeyReusedError(request.idempotencyKey);
      }
      return { booking: asShown(original, now), created: false };
    }

    assertStartsInFuture(request.startsAt, now);
    await this.releaseExpiredHolds(tx, request, now);

    const booking = await tx.orm.public.Booking.create({
      userId: request.userId,
      resourceId: request.resourceId,
      startsAt: request.startsAt,
      endsAt: request.endsAt,
      idempotencyKey: request.idempotencyKey,
      expiresAt: holdEnd(
        now,
        this.secrets.bookingHoldMinutes,
        request.startsAt,
      ),
    });
    await this.events.record(tx, BookingEventType.Created, [booking]);
    return { booking, created: true };
  }

  /** Frees the requested time from holds that were not paid in time. */
  private async releaseExpiredHolds(
    tx: PrismaTransaction,
    { resourceId, startsAt, endsAt }: BookingRequest,
    now: Date,
  ): Promise<void> {
    const lapsed = await tx.orm.public.Booking.where({
      resourceId,
      status: 'PENDING',
    })
      .where((booking) => booking.expiresAt.lte(now))
      .where((booking) => booking.startsAt.lt(endsAt))
      .where((booking) => booking.endsAt.gt(startsAt))
      .select('id')
      .all();
    await this.holdExpiry.expire(
      tx,
      lapsed.map(({ id }) => id),
      now,
    );
  }
}
