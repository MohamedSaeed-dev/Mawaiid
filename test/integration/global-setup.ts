import 'dotenv/config';
import {
  createEmptyDatabase,
  migrateDatabase,
  testDatabaseName,
} from './database';

/** Creates an empty database and applies every migration to it. */
export default async function globalSetup(): Promise<void> {
  await createEmptyDatabase(testDatabaseName);
  migrateDatabase(testDatabaseName);
}
