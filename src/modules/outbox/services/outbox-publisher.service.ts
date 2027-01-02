import { Injectable, Logger } from '@nestjs/common';
import { databaseTime } from '../../../core/database/database-time';
import { PrismaService } from '../../../core/database/services/prisma.service';
import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import { KafkaUnavailableError } from '../../events/errors/events.errors';
import { EventProducerService } from '../../events/services/event-producer.service';
import {
  MAX_ROUND_EVENTS,
  MAX_ROUND_RESOURCES,
  ROUND_IDLE_LIMIT_MS,
  ROUND_SEND_LIMIT_MS,
} from '../constants/outbox.constants';
import { RoundOutcome } from '../enums/round-outcome.enum';
import type { SendResult } from '../interfaces/send-result.interface';
import { refusalDelayMs } from '../rules/delay-rules';
import { toEventMessage } from '../rules/message-rules';
import type { OutboxEvent } from '../types/outbox-event.type';

/**
 * Sends recorded events to Kafka. Any number of instances can do this at the
 * same time, and the events of one resource still arrive in order.
 *
 * An event is sent again if the transaction that marks it as published fails,
 * so every event arrives at least once.
 */
@Injectable()
export class OutboxPublisherService {
  private readonly log = new Logger(OutboxPublisherService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventProducerService,
  ) {}

  /**
   * Sends one batch of waiting events. The transaction stays open meanwhile,
   * because its locks keep other instances away from the same resources. They
   * are locks on events only, so bookings never wait for Kafka.
   *
   * After the signal it sends nothing new, and still marks what was sent.
   */
  async publishRound(stop: AbortSignal): Promise<RoundOutcome> {
    return this.prisma.client.transaction(async (tx) => {
      await this.limitIdleTime(tx);
      const resourceIds = await this.claimResources(tx);
      if (resourceIds.length === 0) return RoundOutcome.Done;

      const events = await this.readEvents(tx, resourceIds);
      const results = await this.send(events, stop);
      await this.saveResults(tx, results);

      if (results.some(({ unavailable }) => unavailable)) {
        return RoundOutcome.KafkaUnavailable;
      }
      return resourceIds.length === MAX_ROUND_RESOURCES ||
        events.length === MAX_ROUND_EVENTS
        ? RoundOutcome.Full
        : RoundOutcome.Done;
    });
  }

  /** Frees the locks if this process hangs while its connection stays open. */
  private async limitIdleTime(tx: PrismaTransaction): Promise<void> {
    await tx.query(
      tx.raw
        .sql`SELECT set_config('idle_in_transaction_session_timeout', ${String(ROUND_IDLE_LIMIT_MS)}, true) AS value`
        .returnsRow({ value: 'pg/text@1' })
        .build(),
    );
  }

  /**
   * Locks the first unpublished event of each resource, which reserves the
   * resource for this instance. Resources that are reserved already, or whose
   * first event waits for another attempt, are skipped.
   *
   * The outer conditions look redundant but are not. PostgreSQL checks them
   * again on the locked row, which another instance may have just published.
   * The waiting time must not move into the inner query, or that would skip the
   * refused event and take the one after it.
   */
  private async claimResources(tx: PrismaTransaction): Promise<string[]> {
    const rows = await tx.query(
      tx.raw.sql`
        SELECT event.resource_id AS id
        FROM (
          SELECT DISTINCT ON (resource_id) sequence
          FROM public.outbox_events
          WHERE published = false
          ORDER BY resource_id, sequence
        ) AS first
        JOIN public.outbox_events AS event ON event.sequence = first.sequence
        WHERE event.published = false
          AND (event.next_attempt_at IS NULL
            OR event.next_attempt_at <= clock_timestamp())
        ORDER BY event.sequence
        LIMIT ${MAX_ROUND_RESOURCES}
        FOR UPDATE OF event SKIP LOCKED`
        .returnsRow({ id: 'pg/uuid@1' })
        .build(),
    );
    return rows.map(({ id }) => id);
  }

  /** A query of its own, so that it sees everything saved before the claim. */
  private async readEvents(
    tx: PrismaTransaction,
    resourceIds: string[],
  ): Promise<OutboxEvent[]> {
    return tx.orm.public.OutboxEvent.where({ published: false })
      .where((event) => event.resourceId.in(resourceIds))
      .orderBy((event) => event.sequence.asc())
      .limit(MAX_ROUND_EVENTS)
      .all();
  }

  /** Sends different resources at the same time. */
  private async send(
    events: OutboxEvent[],
    stop: AbortSignal,
  ): Promise<SendResult[]> {
    const deadline = Date.now() + ROUND_SEND_LIMIT_MS;
    let outage = false;
    const isOver = () => stop.aborted || outage || Date.now() >= deadline;
    const byResource = new Map<string, OutboxEvent[]>();
    for (const event of events) {
      const group = byResource.get(event.resourceId);
      if (group) group.push(event);
      else byResource.set(event.resourceId, [event]);
    }
    return Promise.all(
      [...byResource.values()].map(async (group) => {
        const result = await this.sendInOrder(group, isOver);
        if (result.unavailable) outage = true;
        return result;
      }),
    );
  }

  /** Never throws, because the other resources must finish in any case. */
  private async sendInOrder(
    events: OutboxEvent[],
    isOver: () => boolean,
  ): Promise<SendResult> {
    const sent: string[] = [];
    for (const event of events) {
      if (isOver()) break;
      try {
        await this.events.send(toEventMessage(event));
        sent.push(event.id);
      } catch (error) {
        if (error instanceof KafkaUnavailableError) {
          return { sent, unavailable: true };
        }
        this.log.error(`Event ${event.id} cannot be sent`, error);
        return { sent, refused: event };
      }
    }
    return { sent };
  }

  private async saveResults(
    tx: PrismaTransaction,
    results: SendResult[],
  ): Promise<void> {
    const now = await databaseTime(tx);
    const sent = results.flatMap((result) => result.sent);
    if (sent.length > 0) {
      await tx.orm.public.OutboxEvent.where((event) =>
        event.id.in(sent),
      ).updateAll({ published: true, publishedAt: now });
    }
    for (const { refused } of results) {
      if (!refused) continue;
      const attempts = refused.attempts + 1;
      await tx.orm.public.OutboxEvent.where({ id: refused.id }).updateAll({
        attempts,
        nextAttemptAt: new Date(now.getTime() + refusalDelayMs(attempts)),
      });
    }
  }
}
