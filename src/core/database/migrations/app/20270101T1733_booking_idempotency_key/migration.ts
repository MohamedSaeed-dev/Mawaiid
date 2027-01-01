#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1b3108cf47ce31cde116f92b6c6925e55f86f67efcaa1582169b7e09a2158d31/contract';
import startContract from '../../snapshots/1b3108cf47ce31cde116f92b6c6925e55f86f67efcaa1582169b7e09a2158d31/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6869fcf63cca5f19eaf0505e0dcd5ceba9d63bd25b7213aa94310cc8e586bcac/contract';
import endContract from '../../snapshots/6869fcf63cca5f19eaf0505e0dcd5ceba9d63bd25b7213aa94310cc8e586bcac/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'booking',
        column: col('idempotency_key', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'booking',
        constraint: 'booking_idempotency_key_key',
        columns: ['idempotency_key'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
