#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/85d24c1cb745d0ada0bef71d37a144f290128854e91b478f0a29d8cee3e1fc53/contract';
import endContract from '../../snapshots/85d24c1cb745d0ada0bef71d37a144f290128854e91b478f0a29d8cee3e1fc53/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d3e40338ec9913de178f08445709a200463259d91215ad25ec6b0c306018d2ac/contract';
import startContract from '../../snapshots/d3e40338ec9913de178f08445709a200463259d91215ad25ec6b0c306018d2ac/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'booking_history',
        columns: [
          col('booking_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('event_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('event_type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('recorded_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('sequence', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
        ],
        constraints: [primaryKey(['event_id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'booking_history',
        index: 'booking_history_booking_order_682f0c48',
        columns: ['booking_id', 'sequence'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
