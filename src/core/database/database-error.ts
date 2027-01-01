import { SqlQueryError } from '@prisma/orm-family-sql/errors';

/** The PostgreSQL error code, or undefined for any other kind of error. */
export function databaseErrorCode(error: unknown): string | undefined {
  return SqlQueryError.is(error) ? error.sqlState : undefined;
}

/**
 * Whether a value itself is impossible, such as a number that is too large.
 * These codes share a class, and trying again can never help.
 */
export function isInvalidData(error: unknown): boolean {
  return databaseErrorCode(error)?.startsWith('22') ?? false;
}

/** Whether the database refused a write because of the named constraint. */
export function violatesConstraint(error: unknown, name: string): boolean {
  return SqlQueryError.is(error) && error.constraint === name;
}
