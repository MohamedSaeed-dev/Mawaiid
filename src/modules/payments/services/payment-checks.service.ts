import { Injectable } from '@nestjs/common';
import { databaseTime } from '../../../core/database/database-time';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { PrismaOrm } from '../../../core/database/types/prisma-orm.type';
import { CLAIM_LIMIT_MS, OPEN_STATUSES } from '../constants/payment.constants';
import type { NextCheck } from '../interfaces/next-check.interface';
import { firstCheckAt } from '../rules/payment-rules';
import type { Payment } from '../types/payment.type';
import type { PaymentStatus } from '../types/payment-status.type';

/**
 * Decides which payment is checked next, and by which instance.
 *
 * A payment is never locked while its gateway is asked, because confirming a
 * booking changes it while the resource is locked. An instance claims it by
 * moving its next check ahead instead.
 */
@Injectable()
export class PaymentChecksService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Claims the payment that has been due the longest, so that no other instance
   * gets it until the claim runs out. Returns null if none is due.
   *
   * Call it once for each payment, just before asking the gateway. A claim on
   * several would run out while the later ones wait for the earlier ones.
   *
   * The time is now() and not clock_timestamp(), which cannot use the index. The
   * statuses are written out because the index has the same condition.
   */
  async claimNext(
    skipGateways: readonly string[] = [],
  ): Promise<Payment | null> {
    const { client } = this.prisma;
    const [claimed] = await client.query(
      client.raw.sql`
        UPDATE public.payments
        SET next_check_at = now() + ${CLAIM_LIMIT_MS} * interval '1 millisecond'
        WHERE id = (
          SELECT id
          FROM public.payments
          WHERE status IN ('PENDING', 'RESERVED', 'COLLECTED')
            AND next_check_at <= now()
            AND gateway <> ALL (ARRAY(
              SELECT jsonb_array_elements_text(${JSON.stringify(skipGateways)}::jsonb)))
          ORDER BY next_check_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, booking_id AS "bookingId", gateway,
          gateway_payment_id AS "gatewayPaymentId",
          amount_minor AS "amountMinor", currency, status,
          next_check_at AS "nextCheckAt", check_attempts AS "checkAttempts",
          created_at AS "createdAt", updated_at AS "updatedAt"`
        .returnsRow({
          id: 'pg/uuid@1',
          bookingId: 'pg/uuid@1',
          gateway: 'pg/text@1',
          gatewayPaymentId: { codecId: 'pg/text@1', nullable: true },
          amountMinor: 'pg/int4@1',
          currency: 'sql/char@1',
          status: 'pg/text@1',
          nextCheckAt: 'pg/timestamptz-date@1',
          checkAttempts: 'pg/int4@1',
          createdAt: 'pg/timestamptz-date@1',
          updatedAt: 'pg/timestamptz-date@1',
        })
        .build(),
    );
    if (!claimed) return null;
    return {
      ...claimed,
      currency: claimed.currency as Payment['currency'],
      status: claimed.status as PaymentStatus,
    };
  }

  /**
   * Ends a claim by saving the next check. Does nothing if that time changed
   * since the claim, because the booking changed and its check comes sooner.
   * Returns whether it was saved.
   */
  async scheduleNext(
    { id, nextCheckAt: claimedUntil }: Payment,
    { delayMs, attempts }: NextCheck,
  ): Promise<boolean> {
    const { client } = this.prisma;
    const nextCheckAt =
      delayMs === null
        ? null
        : new Date((await databaseTime(client)).getTime() + delayMs);
    const saved = await client.orm.public.Payment.where({
      id,
      nextCheckAt: claimedUntil,
    }).updateAndCount({ nextCheckAt, checkAttempts: attempts });
    return saved > 0;
  }

  /**
   * Has the payments of these bookings checked soon, because the bookings
   * changed. Call it in the same transaction, with its time.
   */
  async checkSoon(
    bookingIds: string[],
    now: Date,
    orm: PrismaOrm,
  ): Promise<void> {
    if (bookingIds.length === 0) return;
    await orm.public.Payment.where((payment) =>
      payment.bookingId.in(bookingIds),
    )
      .where((payment) => payment.status.in(OPEN_STATUSES))
      .updateAndCount({ nextCheckAt: firstCheckAt(now), checkAttempts: 0 });
  }
}
