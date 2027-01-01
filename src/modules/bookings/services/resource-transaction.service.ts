import { setTimeout as wait } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { databaseErrorCode } from '../../../core/database/database-error';
import { DatabaseErrorCode } from '../../../core/database/enums/database-error-code.enum';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import {
  LOCK_TIMEOUT_MS,
  MAX_DEADLOCK_RETRIES,
} from '../constants/booking.constants';
import {
  BookingBusyError,
  ResourceNotFoundError,
} from '../errors/booking.errors';
import { retryDelayMs } from '../rules/retry-rules';

/** Runs the transactions that change the bookings of a resource. */
@Injectable()
export class ResourceTransactionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Runs the work while the resource is locked, so that transactions for one
   * resource take turns. Everything that changes a booking must use this.
   *
   * After a deadlock the work runs again in a new transaction, so it must not
   * have effects outside the one it receives.
   */
  async run<Result>(
    resourceId: string,
    work: (tx: PrismaTransaction) => Promise<Result>,
  ): Promise<Result> {
    for (let retries = 0; ; retries++) {
      try {
        return await this.prisma.client.transaction(async (tx) => {
          await this.lockResource(tx, resourceId);
          return work(tx);
        });
      } catch (error) {
        const code = databaseErrorCode(error);
        if (code === DatabaseErrorCode.LockNotAvailable) {
          throw new BookingBusyError(error);
        }
        if (code !== DatabaseErrorCode.DeadlockDetected) throw error;
        if (retries >= MAX_DEADLOCK_RETRIES) throw new BookingBusyError(error);
      }
      // The failed transaction has ended, so no lock is held during the wait.
      await wait(retryDelayMs());
    }
  }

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
}
