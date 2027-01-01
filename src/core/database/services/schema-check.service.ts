import { Injectable } from '@nestjs/common';
import { MissingConstraintsError } from '../errors/missing-constraints.error';
import type { RequiredConstraint } from '../interfaces/required-constraint.interface';
import { PrismaService } from './prisma.service';

/** Lets a module check that the database has the constraints it relies on. */
@Injectable()
export class SchemaCheckService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Reports every missing constraint in one error. It compares the table, name
   * and type, but not the full definition.
   */
  async assertConstraintsExist(
    required: readonly RequiredConstraint[],
  ): Promise<void> {
    const { client } = this.prisma;
    // Reading the catalog by name also works when the table does not exist.
    const existing = await client.query(
      client.raw.sql`
        SELECT t.relname::text AS "table", c.conname::text AS name, c.contype::text AS type
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'`
        .returnsRow({
          table: 'pg/text@1',
          name: 'pg/text@1',
          type: 'pg/text@1',
        })
        .build(),
    );
    const missing = required.filter(
      ({ table, name, type }) =>
        !existing.some(
          (found) =>
            found.table === table && found.name === name && found.type === type,
        ),
    );
    if (missing.length > 0) throw new MissingConstraintsError(missing);
  }
}
