import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../core/database/services/prisma.service';
import {
  CLEANUP_BATCH_SIZE,
  CLEANUP_JOB,
  PUBLISHED_EVENT_RETENTION_DAYS,
} from '../constants/retention.constants';

/**
 * Deletes events some time after they were published, so that the table stays
 * small. It never touches an unpublished event, however old it is.
 */
@Injectable()
export class OutboxCleanupService {
  private readonly log = new Logger(OutboxCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every instance runs this at the start of each hour, and they share the work.
   * With waitForCompletion, runs of one instance never overlap, and a shutdown
   * waits for the current one before the database connection closes. The
   * scheduler logs a failure, and the next run tries again.
   */
  @Cron(CronExpression.EVERY_HOUR, {
    name: CLEANUP_JOB,
    waitForCompletion: true,
  })
  async deleteOldEvents(): Promise<void> {
    let total = 0;
    let deleted: number;
    do {
      deleted = await this.deleteBatch();
      total += deleted;
    } while (deleted === CLEANUP_BATCH_SIZE);
    if (total > 0) this.log.log(`Deleted ${total} old published events`);
  }

  /**
   * Skips rows that another instance is deleting. ARRAY makes PostgreSQL
   * choose the batch once, and find its rows without reading the whole table.
   */
  private async deleteBatch(): Promise<number> {
    const { client } = this.prisma;
    const [row] = await client.query(
      client.raw.sql`
        WITH deleted AS (
          DELETE FROM public.outbox_event
          WHERE id = ANY(ARRAY(
            SELECT id FROM public.outbox_event
            WHERE published = true
              AND published_at < now() - make_interval(days => ${PUBLISHED_EVENT_RETENTION_DAYS}::int4)
            ORDER BY published_at
            LIMIT ${CLEANUP_BATCH_SIZE}::int4
            FOR UPDATE SKIP LOCKED
          ))
          RETURNING id
        )
        SELECT count(*)::int4 AS count FROM deleted`
        .returnsRow({ count: 'pg/int4@1' })
        .build(),
    );
    return row!.count;
  }
}
