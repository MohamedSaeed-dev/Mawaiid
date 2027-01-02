import { Client } from 'pg';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';

// The migration that prepares the outbox for publishing, run on a database that
// already has events.
describe('outbox publishing migration', () => {
  const database = 'mawaiid_test_outbox_migration';
  const BEFORE = '20270101T1935_payment_lifecycle';
  // Later migrations rename the table.
  const MIGRATION = '20270101T2054_outbox_publishing';
  const A = '0197a000-0000-7000-8000-00000000000a';
  const B = '0197a000-0000-7000-8000-00000000000b';
  // The time in an id is when its event was written.
  const FIRST = '0197a000-0001-7000-8000-000000000000';
  const SECOND = '0197a000-0002-7000-8000-000000000000';
  const THIRD = '0197a000-0003-7000-8000-000000000000';
  let db: Client | undefined;

  beforeEach(async () => {
    await createEmptyDatabase(database);
    migrateDatabase(database, BEFORE);
    db = new Client({ connectionString: testDatabaseUrl(database) });
    await db.connect();
  });

  afterEach(async () => {
    await db?.end();
    await dropDatabase(database);
  });

  const insert = (id: string, payload: object, createdAt: string) =>
    db!.query(
      `INSERT INTO outbox_event
         (id, aggregate_type, aggregate_id, event_type, payload, created_at)
       VALUES ($1, 'booking', $1, 'booking.test', $2, $3)`,
      [id, payload, createdAt],
    );

  it('gives existing events their resource and the order they were written', async () => {
    // Neither the order of the rows nor created_at is the real order.
    await insert(THIRD, { resourceId: A }, '2027-01-01T10:00:00Z');
    await insert(FIRST, { resourceId: A }, '2027-01-01T10:00:02Z');
    await insert(SECOND, { resourceId: B }, '2027-01-01T10:00:01Z');

    migrateDatabase(database, MIGRATION);

    const { rows } = await db!.query(
      `SELECT id, resource_id, sequence::int, attempts, next_attempt_at
       FROM outbox_event ORDER BY sequence`,
    );
    const untried = { attempts: 0, next_attempt_at: null };
    expect(rows).toEqual([
      { id: FIRST, resource_id: A, sequence: 1, ...untried },
      { id: SECOND, resource_id: B, sequence: 2, ...untried },
      { id: THIRD, resource_id: A, sequence: 3, ...untried },
    ]);

    const { rows: next } = await db!.query(
      `INSERT INTO outbox_event
         (resource_id, aggregate_type, aggregate_id, event_type, payload)
       VALUES ($1, 'booking', $1, 'booking.test', '{}')
       RETURNING sequence::int`,
      [A],
    );
    expect(next).toEqual([{ sequence: 4 }]);
  });

  it('changes nothing if an event does not name its resource', async () => {
    await insert(FIRST, {}, '2027-01-01T10:00:00Z');

    expect(() => migrateDatabase(database, MIGRATION)).toThrow();

    const { rows } = await db!.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'outbox_event' AND column_name = 'sequence'`,
    );
    expect(rows).toEqual([]);
  });
});
