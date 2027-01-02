import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { databaseTime } from '../../../core/database/database-time';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import { Secrets } from '../../../core/secrets/secrets';
import { PaymentChecksService } from '../../payments/services/payment-checks.service';
import {
  EXPIRY_RUN_LIMIT_MS,
  MAX_EXPIRED_HOLDS,
} from '../constants/booking.constants';
import { BookingEventType } from '../enums/booking-event-type.enum';
import { BookingBusyError } from '../errors/booking.errors';
import type { Booking } from '../types/booking.type';
import { BookingEventsService } from './booking-events.service';
import { ResourceTransactionService } from './resource-transaction.service';

/** Ends the holds that were not paid in time. */
@Injectable()
export class HoldExpiryService implements OnModuleDestroy {
  private readonly log = new Logger(HoldExpiryService.name);
  private stopping = false;

  constructor(
    private readonly secrets: Secrets,
    private readonly prisma: PrismaService,
    private readonly transactions: ResourceTransactionService,
    private readonly events: BookingEventsService,
    private readonly paymentChecks: PaymentChecksService,
  ) {}

  /**
   * Expires those of the bookings that are still lapsed holds, and returns
   * them. Their payments are checked soon, because money may have to go back.
   * Call it while their resource is locked, with the time read after the
   * lock.
   */
  async expire(
    tx: PrismaTransaction,
    ids: string[],
    now: Date,
  ): Promise<Booking[]> {
    if (ids.length === 0) return [];
    const expired = await tx.orm.public.Booking.where({ status: 'PENDING' })
      .where((booking) => booking.id.in(ids))
      .where((booking) => booking.expiresAt.lte(now))
      .updateAll({ status: 'EXPIRED' });
    await this.events.record(tx, BookingEventType.Expired, expired);
    await this.paymentChecks.checkSoon(
      expired.map(({ id }) => id),
      now,
      tx.orm,
    );
    return expired;
  }

  /**
   * Expires the holds that nobody competes for, longest overdue first. Several
   * instances can run this at the same time: the second one to lock a resource
   * finds its holds already expired.
   *
   * Each resource needs its own lock, so each gets its own transaction.
   * A resource that fails is left to the next run, so it never stops the
   * others.
   */
  async expireOverdueHolds(): Promise<void> {
    if (!this.secrets.holdExpiry) return;
    const deadline = Date.now() + EXPIRY_RUN_LIMIT_MS;
    let total = 0;
    for (const [resourceId, ids] of await this.findOverdue()) {
      if (this.stopping || Date.now() >= deadline) break;
      try {
        total += await this.expireForResource(resourceId, ids);
      } catch (error) {
        if (error instanceof BookingBusyError) {
          this.log.warn(`Resource ${resourceId} is busy. Its holds wait`);
        } else {
          this.log.error(`Holds of ${resourceId} could not expire`, error);
        }
      }
    }
    if (total > 0) this.log.log(`Expired ${total} holds`);
  }

  /** The scheduler waits for the current run, so without this it could be long. */
  onModuleDestroy(): void {
    this.stopping = true;
  }

  /** The ids of overdue holds, by resource. */
  private async findOverdue(): Promise<Map<string, string[]>> {
    const { client } = this.prisma;
    const now = await databaseTime(client);
    const holds = await client.orm.public.Booking.where({ status: 'PENDING' })
      .where((booking) => booking.expiresAt.lte(now))
      .orderBy((booking) => booking.expiresAt.asc())
      .limit(MAX_EXPIRED_HOLDS)
      .select('id', 'resourceId')
      .all();
    const byResource = new Map<string, string[]>();
    for (const { id, resourceId } of holds) {
      const ids = byResource.get(resourceId);
      if (ids) ids.push(id);
      else byResource.set(resourceId, [id]);
    }
    return byResource;
  }

  private async expireForResource(
    resourceId: string,
    ids: string[],
  ): Promise<number> {
    const expired = await this.transactions.run(resourceId, async (tx) =>
      this.expire(tx, ids, await databaseTime(tx)),
    );
    return expired.length;
  }
}
