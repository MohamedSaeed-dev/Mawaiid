#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1b3108cf47ce31cde116f92b6c6925e55f86f67efcaa1582169b7e09a2158d31/contract';
import endContract from '../../snapshots/1b3108cf47ce31cde116f92b6c6925e55f86f67efcaa1582169b7e09a2158d31/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createExtension({ schema: 'public', extension: 'btree_gist' }),
      this.createTable({
        schema: 'public',
        table: 'booking',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('ends_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expires_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'uuid', {
            notNull: true,
            default: fn(sql`uuidv7()`),
            codecRef: { codecId: 'pg/uuid@1' },
          }),
          col('resource_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('starts_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('booking_starts_before_ends_3fd1ae5c', sql`starts_at < ends_at`),
          checkExpression(
            'booking_status_check_62239f48',
            sql`"status" IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'outbox_event',
        columns: [
          col('aggregate_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('aggregate_type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('event_type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', {
            notNull: true,
            default: fn(sql`uuidv7()`),
            codecRef: { codecId: 'pg/uuid@1' },
          }),
          col('payload', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('published', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('published_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'outbox_event_published_matches_time_c6082c49',
            sql`published = (published_at IS NOT NULL)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'payment',
        columns: [
          col('amount_minor', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('booking_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'character(3)', {
            notNull: true,
            codecRef: { codecId: 'sql/char@1', typeParams: { length: 3 } },
          }),
          col('id', 'uuid', {
            notNull: true,
            default: fn(sql`uuidv7()`),
            codecRef: { codecId: 'pg/uuid@1' },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('payment_amount_positive_6a9648c5', sql`amount_minor > 0`),
          checkExpression('payment_currency_format_c6d8a335', sql`currency ~ '^[A-Z]{3}$'`),
          checkExpression(
            'payment_status_check_91efd13f',
            sql`"status" IN ('PENDING', 'SUCCEEDED', 'FAILED')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'resource',
        columns: [
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'uuid', {
            notNull: true,
            default: fn(sql`uuidv7()`),
            codecRef: { codecId: 'pg/uuid@1' },
          }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      // Written by hand: Prisma has no operation for exclusion constraints.
      // Two bookings of one resource may not overlap while both block its time.
      // '[)' excludes the end, so back-to-back bookings are allowed.
      rawSql({
        id: 'booking.booking_no_overlap',
        label: 'Reject overlapping bookings of one resource',
        operationClass: 'additive',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'booking_no_overlap does not exist',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM pg_constraint
              WHERE conname = 'booking_no_overlap'
                AND conrelid = '"public"."booking"'::regclass)`,
          },
        ],
        execute: [
          {
            description: 'add booking_no_overlap',
            sql: `ALTER TABLE "public"."booking"
              ADD CONSTRAINT "booking_no_overlap" EXCLUDE USING gist (
                "resource_id" WITH =,
                tstzrange("starts_at", "ends_at", '[)') WITH &&
              ) WHERE ("status" IN ('PENDING', 'CONFIRMED'))`,
          },
        ],
        postcheck: [
          {
            description: 'booking_no_overlap is an exclusion constraint',
            sql: `SELECT EXISTS (
              SELECT 1 FROM pg_constraint
              WHERE conname = 'booking_no_overlap'
                AND contype = 'x'
                AND conrelid = '"public"."booking"'::regclass)`,
          },
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'booking',
        index: 'booking_resource_id_idx_627572c9',
        columns: ['resource_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'outbox_event',
        index: 'outbox_event_unpublished_c4bb15ef',
        columns: ['created_at'],
        extras: { where: sql`(published = false)` },
      }),
      this.createIndex({
        schema: 'public',
        table: 'payment',
        index: 'payment_booking_id_idx_aeea169b',
        columns: ['booking_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'booking',
        foreignKey: {
          name: 'booking_resource_id_fkey',
          columns: ['resource_id'],
          references: { schema: 'public', table: 'resource', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'payment',
        foreignKey: {
          name: 'payment_booking_id_fkey',
          columns: ['booking_id'],
          references: { schema: 'public', table: 'booking', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
