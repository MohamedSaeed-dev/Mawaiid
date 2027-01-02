import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

/** Saves an account whose password nobody knows, and returns its id. */
export async function createUser(
  db: Client,
  {
    id = randomUUID(),
    email = `${id}@example.com`,
    role = 'CUSTOMER',
  }: { id?: string; email?: string; role?: 'CUSTOMER' | 'ADMIN' } = {},
): Promise<string> {
  await db.query(
    `INSERT INTO users (id, email, password_hash, role) VALUES ($1, $2, '!', $3)`,
    [id, email, role],
  );
  return id;
}
