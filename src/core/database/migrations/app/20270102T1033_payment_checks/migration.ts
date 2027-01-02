#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/3adbc84b3f36c6c3c2d119b9ab5e8581304619894ae2907dee95b310d53d8823/contract';
import endContract from '../../snapshots/3adbc84b3f36c6c3c2d119b9ab5e8581304619894ae2907dee95b310d53d8823/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/eb304915255bd9dcbbb05eabbdc06a84d8715e8afd0abbdae27a3328330e6209/contract';
import startContract from '../../snapshots/eb304915255bd9dcbbb05eabbdc06a84d8715e8afd0abbdae27a3328330e6209/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, rawSql, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'payments',
        column: col('check_attempts', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'payments',
        column: col('next_check_at', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      // Final payments keep an empty time, because nothing is left to check.
      rawSql({
        id: 'payments.fill_next_check_at',
        label: 'Make every payment that is not final due at once',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'no payment has a next check yet',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM "public"."payments" WHERE "next_check_at" IS NOT NULL)`,
          },
        ],
        execute: [
          {
            description: 'set next_check_at to the current time',
            sql: `UPDATE "public"."payments" SET "next_check_at" = now()
              WHERE "status" IN ('PENDING', 'RESERVED', 'COLLECTED')`,
          },
        ],
        postcheck: [
          {
            description: 'exactly the payments that are not final have a next check',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM "public"."payments"
              WHERE ("next_check_at" IS NOT NULL)
                <> ("status" IN ('PENDING', 'RESERVED', 'COLLECTED')))`,
          },
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'payments',
        index: 'payment_next_check_99da4319',
        columns: ['next_check_at'],
        extras: { where: sql`(status IN ('PENDING', 'RESERVED', 'COLLECTED'))` },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
