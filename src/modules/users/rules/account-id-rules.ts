import { z } from 'zod';
import { InvalidAccountIdError } from '../errors/make-admin.errors';

const argumentsSchema = z.tuple([z.uuid()]);

/**
 * Reads the account id from the arguments of a command. An email address is
 * refused: addresses are not verified, so a stranger could have registered it.
 */
export function readAccountId(args: readonly string[]): string {
  const result = argumentsSchema.safeParse(args);
  if (!result.success) throw new InvalidAccountIdError();
  return result.data[0];
}
