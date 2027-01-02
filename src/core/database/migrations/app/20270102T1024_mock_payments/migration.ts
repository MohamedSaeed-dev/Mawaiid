#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/ea9bd90ffa5545c5fe997fd5d427d5342404e7f7b7ea4a8ae93f3f2a4b38cc8d/contract';
import startContract from '../../snapshots/ea9bd90ffa5545c5fe997fd5d427d5342404e7f7b7ea4a8ae93f3f2a4b38cc8d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/eb304915255bd9dcbbb05eabbdc06a84d8715e8afd0abbdae27a3328330e6209/contract';
import endContract from '../../snapshots/eb304915255bd9dcbbb05eabbdc06a84d8715e8afd0abbdae27a3328330e6209/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'mock_payments',
        columns: [
          col('amount_minor', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'character(3)', {
            notNull: true,
            codecRef: { codecId: 'sql/char@1', typeParams: { length: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'mock_payments_status_check_ce19f874',
            sql`"status" IN ('PENDING', 'RESERVED', 'COLLECTED', 'RELEASED', 'REFUNDED', 'FAILED')`,
          ),
        ],
      }),
      // The mock reserves a payment as soon as it starts, so one that is saved as
      // pending was already paid as far as the mock knew.
      rawSql({
        id: 'mock_payments.fill_from_payments',
        label: 'Give the mock gateway the payments that it started',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'the mock remembers no payments yet',
            sql: `SELECT NOT EXISTS (SELECT 1 FROM "public"."mock_payments")`,
          },
        ],
        execute: [
          {
            description: 'copy every payment that started at the mock',
            sql: `INSERT INTO "public"."mock_payments"
                ("id", "status", "amount_minor", "currency", "created_at")
              SELECT "gateway_payment_id",
                CASE "status" WHEN 'PENDING' THEN 'RESERVED' ELSE "status" END,
                "amount_minor", "currency", "created_at"
              FROM "public"."payments"
              WHERE "gateway" = 'mock' AND "gateway_payment_id" IS NOT NULL`,
          },
        ],
        postcheck: [
          {
            description: 'the mock knows every payment that started there',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM "public"."payments" AS payment
              LEFT JOIN "public"."mock_payments" AS mock
                ON mock."id" = payment."gateway_payment_id"
              WHERE payment."gateway" = 'mock'
                AND payment."gateway_payment_id" IS NOT NULL
                AND mock."id" IS NULL)`,
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
