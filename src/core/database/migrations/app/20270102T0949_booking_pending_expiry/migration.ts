#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/85d24c1cb745d0ada0bef71d37a144f290128854e91b478f0a29d8cee3e1fc53/contract';
import startContract from '../../snapshots/85d24c1cb745d0ada0bef71d37a144f290128854e91b478f0a29d8cee3e1fc53/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8dea523c7f89eb7fb780ce050b73b4aae210a9f3c20cccf0855faffe6ea4ea61/contract';
import endContract from '../../snapshots/8dea523c7f89eb7fb780ce050b73b4aae210a9f3c20cccf0855faffe6ea4ea61/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'booking',
        index: 'booking_pending_expiry_af289aab',
        columns: ['expires_at'],
        extras: { where: sql`(status = 'PENDING')` },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
