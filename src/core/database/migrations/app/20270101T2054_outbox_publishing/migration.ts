#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/63b1ce6fd5f993b4e77c6a8387ad0ab2204b48bfb9b13fa8cfe4c6ab04e4e670/contract';
import startContract from '../../snapshots/63b1ce6fd5f993b4e77c6a8387ad0ab2204b48bfb9b13fa8cfe4c6ab04e4e670/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d3e40338ec9913de178f08445709a200463259d91215ad25ec6b0c306018d2ac/contract';
import endContract from '../../snapshots/d3e40338ec9913de178f08445709a200463259d91215ad25ec6b0c306018d2ac/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, rawSql, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropIndex({
        schema: 'public',
        table: 'outbox_event',
        index: 'outbox_event_unpublished_c4bb15ef',
      }),
      this.addColumn({
        schema: 'public',
        table: 'outbox_event',
        column: col('attempts', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'outbox_event',
        column: col('next_attempt_at', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'outbox_event',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      // The next step replaces this value in every existing event.
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'outbox_event',
        column: 'resource_id',
        type: 'uuid',
        temporaryDefault: sql`'00000000-0000-0000-0000-000000000000'`,
      }),
      // Ids contain the time when the event was written, under the resource lock.
      // created_at is when the transaction started, before it waited for the lock.
      rawSql({
        id: 'outbox_event.fill_resource_id_and_sequence',
        label: 'Give existing events their resource, and number them in order',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'every event names its resource in the payload',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM "public"."outbox_event"
              WHERE "payload"->>'resourceId' IS NULL)`,
          },
        ],
        execute: [
          {
            description: 'fill resource_id and sequence',
            sql: `UPDATE "public"."outbox_event" AS event
              SET "resource_id" = (event."payload"->>'resourceId')::uuid,
                "sequence" = numbered.position
              FROM (
                SELECT "id", row_number() OVER (ORDER BY "id") AS position
                FROM "public"."outbox_event"
              ) AS numbered
              WHERE numbered."id" = event."id"`,
          },
        ],
        postcheck: [
          {
            description: 'resource_id matches the payload, and sequence follows the ids',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM (
                SELECT "resource_id"::text IS DISTINCT FROM lower("payload"->>'resourceId')
                  OR "sequence" <> row_number() OVER (ORDER BY "id") AS wrong
                FROM "public"."outbox_event"
              ) AS events
              WHERE wrong)`,
          },
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'outbox_event',
        constraint: 'outbox_event_sequence_key',
        columns: ['sequence'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'outbox_event',
        index: 'outbox_event_published_72cc3bc9',
        columns: ['published_at'],
        extras: { where: sql`(published = true)` },
      }),
      this.createIndex({
        schema: 'public',
        table: 'outbox_event',
        index: 'outbox_event_unpublished_4bd00819',
        columns: ['resource_id', 'sequence'],
        extras: { where: sql`(published = false)` },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
