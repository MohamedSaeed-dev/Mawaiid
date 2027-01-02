import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/services/prisma.service';
import { SESSION_CLEANUP_BATCH_SIZE } from '../constants/auth.constants';

/**
 * Deletes sessions that have reached their absolute end, so that the table stays
 * small. They do not work any more, whether they are deleted or not. One that
 * only was not used for too long stays until then, at most a day.
 */
@Injectable()
export class SessionCleanupService {
  private readonly log = new Logger(SessionCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Several instances can run this at the same time, and they share the work. */
  async deleteEndedSessions(): Promise<void> {
    let total = 0;
    let deleted: number;
    do {
      deleted = await this.deleteBatch();
      total += deleted;
    } while (deleted === SESSION_CLEANUP_BATCH_SIZE);
    if (total > 0) this.log.log(`Deleted ${total} ended sessions`);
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
          DELETE FROM public.sessions
          WHERE id = ANY(ARRAY(
            SELECT id FROM public.sessions
            WHERE expires_at <= now()
            ORDER BY expires_at
            LIMIT ${SESSION_CLEANUP_BATCH_SIZE}::int4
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
