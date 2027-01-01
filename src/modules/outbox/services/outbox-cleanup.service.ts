import {
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/services/prisma.service';
import {
  CLEANUP_BATCH_SIZE,
  CLEANUP_INTERVAL_MS,
  PUBLISHED_EVENT_RETENTION_DAYS,
} from '../constants/retention.constants';

/**
 * Deletes events some time after they were published, so that the table stays
 * small. It never touches an unpublished event, however old it is.
 *
 * It runs when the application starts and then every hour. Several instances
 * can run it at the same time.
 */
@Injectable()
export class OutboxCleanupService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly log = new Logger(OutboxCleanupService.name);
  private timer?: NodeJS.Timeout;
  private currentRun?: Promise<void>;
  private stopping = false;

  constructor(private readonly prisma: PrismaService) {}

  /** Does not wait for the first run, so that it cannot delay the start. */
  onApplicationBootstrap(): void {
    this.startRun();
  }

  /** Runs before the database connection closes. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.currentRun;
  }

  /** Deletes everything that is old enough, and returns how many events. */
  async deleteOldEvents(): Promise<number> {
    let total = 0;
    while (!this.stopping) {
      const deleted = await this.deleteBatch();
      total += deleted;
      if (deleted < CLEANUP_BATCH_SIZE) break;
    }
    return total;
  }

  private startRun(): void {
    this.currentRun = this.run();
  }

  /** The next run is planned after this one ends, so they never overlap. */
  private async run(): Promise<void> {
    try {
      const deleted = await this.deleteOldEvents();
      if (deleted > 0) this.log.log(`Deleted ${deleted} old published events`);
    } catch (error) {
      this.log.error('Could not delete old events, will try again', error);
    }
    if (!this.stopping) {
      this.timer = setTimeout(() => this.startRun(), CLEANUP_INTERVAL_MS);
    }
  }

  /**
   * Skips rows that another instance is deleting. MATERIALIZED makes
   * PostgreSQL choose the batch once, so it never exceeds the limit.
   */
  private async deleteBatch(): Promise<number> {
    const { client } = this.prisma;
    const [row] = await client.query(
      client.raw.sql`
        WITH old AS MATERIALIZED (
          SELECT id FROM public.outbox_event
          WHERE published = true
            AND published_at < now() - make_interval(days => ${PUBLISHED_EVENT_RETENTION_DAYS}::int4)
          ORDER BY published_at
          LIMIT ${CLEANUP_BATCH_SIZE}::int4
          FOR UPDATE SKIP LOCKED
        ), deleted AS (
          DELETE FROM public.outbox_event AS event
          USING old
          WHERE event.id = old.id
          RETURNING event.id
        )
        SELECT count(*)::int4 AS count FROM deleted`
        .returnsRow({ count: 'pg/int4@1' })
        .build(),
    );
    return row!.count;
  }
}
