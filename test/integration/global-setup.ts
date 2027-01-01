import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { Client } from 'pg';
import {
  adminDatabaseUrl,
  testDatabaseName,
  testDatabaseUrl,
} from './database';

const prismaCli = join(
  dirname(require.resolve('prisma/package.json')),
  'dist/prisma.js',
);

/** Creates an empty database and applies every migration to it. */
export default async function globalSetup(): Promise<void> {
  const admin = new Client({ connectionString: adminDatabaseUrl() });
  await admin.connect();
  try {
    await admin.query(
      `DROP DATABASE IF EXISTS "${testDatabaseName}" WITH (FORCE)`,
    );
    await admin.query(`CREATE DATABASE "${testDatabaseName}"`);
  } finally {
    await admin.end();
  }

  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'migrate', '--db', testDatabaseUrl()],
    { stdio: 'pipe' },
  );
}
