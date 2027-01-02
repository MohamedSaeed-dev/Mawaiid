#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1cb6c7647f15d39cb309466deff18ca2166dfba23eb0397dcbea3f4b65dec6b7/contract';
import endContract from '../../snapshots/1cb6c7647f15d39cb309466deff18ca2166dfba23eb0397dcbea3f4b65dec6b7/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/de3902463ff870017b16c4a7cae15a47c9c7f47cab395c5367d495e38bf1e5ec/contract';
import startContract from '../../snapshots/de3902463ff870017b16c4a7cae15a47c9c7f47cab395c5367d495e38bf1e5ec/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

const PLACEHOLDER_ID = '00000000-0000-7000-8000-000000000000';
const PLACEHOLDER_EMAIL = 'bookings-without-owner@mawaiid.invalid';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'bookings',
        column: col('user_id', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
      }),
      // Bookings from before accounts existed go to an account that cannot sign
      // in. A database without such bookings never gets it. If the address is
      // already taken, this fails, so that nobody receives them by accident.
      rawSql({
        id: 'bookings.give_old_ones_an_owner',
        label: 'Give the bookings without an owner to a placeholder account',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'no booking has an owner yet',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM "public"."bookings" WHERE "user_id" IS NOT NULL)`,
          },
        ],
        execute: [
          {
            description: 'create the placeholder account if there are bookings',
            sql: `INSERT INTO "public"."users" ("id", "email", "password_hash", "role")
              SELECT '${PLACEHOLDER_ID}', '${PLACEHOLDER_EMAIL}', '!', 'CUSTOMER'
              WHERE EXISTS (SELECT 1 FROM "public"."bookings")`,
          },
          {
            description: 'give it every booking',
            sql: `UPDATE "public"."bookings" SET "user_id" = '${PLACEHOLDER_ID}'`,
          },
        ],
        postcheck: [
          {
            description: 'every booking has an owner',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM "public"."bookings" WHERE "user_id" IS NULL)`,
          },
        ],
      }),
      this.setNotNull({ schema: 'public', table: 'bookings', column: 'user_id' }),
      this.addForeignKey({
        schema: 'public',
        table: 'bookings',
        foreignKey: {
          name: 'bookings_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      // The key was unique across all users. Now it is for each of them.
      this.dropConstraint({
        schema: 'public',
        table: 'bookings',
        constraint: 'bookings_idempotency_key_key',
      }),
      this.addUnique({
        schema: 'public',
        table: 'bookings',
        constraint: 'bookings_user_id_idempotency_key_key',
        columns: ['user_id', 'idempotency_key'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
