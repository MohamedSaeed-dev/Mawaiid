import { SqlQueryError } from '@prisma/orm-family-sql/errors';

/** The PostgreSQL error code, or undefined for any other kind of error. */
export function databaseErrorCode(error: unknown): string | undefined {
  return SqlQueryError.is(error) ? error.sqlState : undefined;
}

/** Whether the database refused a write because of the named constraint. */
export function violatesConstraint(error: unknown, name: string): boolean {
  return SqlQueryError.is(error) && error.constraint === name;
}
