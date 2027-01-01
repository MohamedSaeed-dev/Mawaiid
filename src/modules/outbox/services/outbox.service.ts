import { Injectable } from '@nestjs/common';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import type { OutboxRecord } from '../interfaces/outbox-record.interface';

@Injectable()
export class OutboxService {
  /**
   * Records an event to publish. It takes the caller's transaction, so the
   * event is saved only if the change it describes is saved.
   *
   * Call it while the resource is locked. The database numbers the events, and
   * the lock makes those numbers match the order in which things happened.
   */
  async record(tx: PrismaTransaction, event: OutboxRecord): Promise<void> {
    await tx.orm.public.OutboxEvent.create({ ...event });
  }
}
