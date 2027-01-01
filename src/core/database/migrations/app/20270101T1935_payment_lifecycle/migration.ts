#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/63b1ce6fd5f993b4e77c6a8387ad0ab2204b48bfb9b13fa8cfe4c6ab04e4e670/contract';
import endContract from '../../snapshots/63b1ce6fd5f993b4e77c6a8387ad0ab2204b48bfb9b13fa8cfe4c6ab04e4e670/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6869fcf63cca5f19eaf0505e0dcd5ceba9d63bd25b7213aa94310cc8e586bcac/contract';
import startContract from '../../snapshots/6869fcf63cca5f19eaf0505e0dcd5ceba9d63bd25b7213aa94310cc8e586bcac/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'payment',
        constraint: 'payment_status_check_91efd13f',
      }),
      this.addColumn({
        schema: 'public',
        table: 'payment',
        column: col('gateway_payment_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      // Every payment so far was a mock.
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'payment',
        column: 'gateway',
        type: 'text',
        temporaryDefault: sql`'mock'`,
      }),
      // Resources made before prices existed cost 100.00 SAR. They are only
      // local test data.
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'resource',
        column: 'currency',
        type: 'character(3)',
        temporaryDefault: sql`'SAR'`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'resource',
        column: 'price_minor',
        type: 'int4',
        temporaryDefault: sql`10000`,
      }),
      this.replaceStoredValue({
        schema: 'public',
        table: 'payment',
        column: 'status',
        from: 'SUCCEEDED',
        to: 'COLLECTED',
        codecRef: { codecId: 'pg/text@1' },
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'payment',
        constraint: 'payment_status_check_ce19f874',
        expression: sql`"status" IN ('PENDING', 'RESERVED', 'COLLECTED', 'RELEASED', 'REFUNDED', 'FAILED')`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'payment',
        constraint: 'payment_gateway_gateway_payment_id_key',
        columns: ['gateway', 'gateway_payment_id'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'resource',
        constraint: 'resource_currency_format_c6d8a335',
        expression: sql`currency ~ '^[A-Z]{3}$'`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'resource',
        constraint: 'resource_price_positive_b2dd20cc',
        expression: sql`price_minor > 0`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
