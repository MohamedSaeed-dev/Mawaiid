import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { Client } from 'pg';

const prismaCli = join(
  dirname(require.resolve('prisma/package.json')),
  'dist/prisma.js',
);

/** Integration tests run in their own database, never the development one. */
export const testDatabaseName = 'mawaiid_test';

export function adminDatabaseUrl(): string {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL is not set: copy .env.example to .env');
  }
  return url;
}

export function testDatabaseUrl(name = testDatabaseName): string {
  const url = new URL(adminDatabaseUrl());
  url.pathname = `/${name}`;
  return url.toString();
}

/** Runs one statement and closes the connection. */
export async function execute(url: string, sql: string): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export async function dropDatabase(name: string): Promise<void> {
  await execute(
    adminDatabaseUrl(),
    `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`,
  );
}

/** Replaces the database with an empty one. */
export async function createEmptyDatabase(name: string): Promise<void> {
  await dropDatabase(name);
  await execute(adminDatabaseUrl(), `CREATE DATABASE "${name}"`);
}

/** Applies every migration, or only those up to and including the given one. */
export function migrateDatabase(name: string, upTo?: string): void {
  execFileSync(
    process.execPath,
    [
      prismaCli,
      'db',
      'migrate',
      '--db',
      testDatabaseUrl(name),
      ...(upTo ? ['--to', upTo] : []),
    ],
    { stdio: 'pipe' },
  );
}
