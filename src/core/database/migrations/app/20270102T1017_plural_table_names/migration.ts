#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/8dea523c7f89eb7fb780ce050b73b4aae210a9f3c20cccf0855faffe6ea4ea61/contract';
import startContract from '../../snapshots/8dea523c7f89eb7fb780ce050b73b4aae210a9f3c20cccf0855faffe6ea4ea61/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ea9bd90ffa5545c5fe997fd5d427d5342404e7f7b7ea4a8ae93f3f2a4b38cc8d/contract';
import endContract from '../../snapshots/ea9bd90ffa5545c5fe997fd5d427d5342404e7f7b7ea4a8ae93f3f2a4b38cc8d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      ...this.renameTable({ schema: 'public', table: 'booking', to: 'bookings' }),
      ...this.renameTable({ schema: 'public', table: 'booking_history', to: 'booking_histories' }),
      ...this.renameTable({ schema: 'public', table: 'outbox_event', to: 'outbox_events' }),
      ...this.renameTable({ schema: 'public', table: 'payment', to: 'payments' }),
      ...this.renameTable({ schema: 'public', table: 'resource', to: 'resources' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
