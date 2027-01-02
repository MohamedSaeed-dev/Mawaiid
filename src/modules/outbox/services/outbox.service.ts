import { Injectable } from '@nestjs/common';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import type { OutboxRecord } from '../interfaces/outbox-record.interface';

@Injectable()
export class OutboxService {
  /**
   * Records events to publish, in one statement however many there are. It
   * takes the caller's transaction, so they are saved only if the changes they
   * describe are saved.
   *
   * Call it while the resource is locked. The database numbers the events, and
   * the lock makes those numbers match the order in which things happened.
   */
  async record(
    tx: PrismaTransaction,
    events: readonly OutboxRecord[],
  ): Promise<void> {
    if (events.length === 0) return;
    await tx.orm.public.OutboxEvent.createAll(
      events.map((event) => ({ ...event })),
    );
  }
}
