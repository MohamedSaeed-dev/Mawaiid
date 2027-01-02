import { Client } from 'pg';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';

// The migration that gives the tables plural names, run on a database that
// already has rows in all of them.
describe('plural table names migration', () => {
  const database = 'mawaiid_test_table_names_migration';
  const BEFORE = '20270102T0949_booking_pending_expiry';
  const MIGRATION = '20270102T1017_plural_table_names';
  const NEW_NAMES = {
    booking: 'bookings',
    booking_history: 'booking_histories',
    outbox_event: 'outbox_events',
    payment: 'payments',
    resource: 'resources',
  };
  const RESOURCE = '0197a000-0000-7000-8000-00000000000a';
  const BOOKING = '0197a000-0000-7000-8000-00000000000b';
  let db: Client | undefined;

  const readAll = async (tables: string[]) => {
    const contents: unknown[] = [];
    for (const table of tables) {
      contents.push((await db!.query(`SELECT * FROM public.${table}`)).rows);
    }
    return contents;
  };

  beforeAll(async () => {
    await createEmptyDatabase(database);
    migrateDatabase(database, BEFORE);
    db = new Client({ connectionString: testDatabaseUrl(database) });
    await db.connect();
    await db.query(`
      INSERT INTO resource (id, name, price_minor, currency)
      VALUES ('${RESOURCE}', 'Court', 10000, 'SAR');
      INSERT INTO booking (id, resource_id, starts_at, ends_at, status)
      VALUES ('${BOOKING}', '${RESOURCE}', '2030-01-01T10:00Z',
        '2030-01-01T11:00Z', 'CONFIRMED');
      INSERT INTO payment (booking_id, gateway, amount_minor, currency)
      VALUES ('${BOOKING}', 'mock', 10000, 'SAR');
      INSERT INTO outbox_event
        (resource_id, aggregate_type, aggregate_id, event_type, payload)
      VALUES ('${RESOURCE}', 'booking', '${BOOKING}', 'booking.created', '{}');
      INSERT INTO booking_history
        (event_id, booking_id, event_type, sequence, recorded_at)
      VALUES (uuidv7(), '${BOOKING}', 'booking.created', 1, now());`);
  });

  afterAll(async () => {
    await db?.end();
    await dropDatabase(database);
  });

  it('renames every table and keeps its rows', async () => {
    const before = await readAll(Object.keys(NEW_NAMES));
    for (const rows of before) expect(rows).toHaveLength(1);

    migrateDatabase(database, MIGRATION);

    expect(await readAll(Object.values(NEW_NAMES))).toEqual(before);
    const { rows } = await db!.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'
       ORDER BY tablename`,
    );
    expect(rows.map(({ tablename }) => tablename)).toEqual(
      Object.values(NEW_NAMES).sort(),
    );
  });

  it('still rejects overlapping bookings', async () => {
    await expect(
      db!.query(
        `INSERT INTO bookings (resource_id, starts_at, ends_at)
         VALUES ($1, '2030-01-01T10:30Z', '2030-01-01T11:30Z')`,
        [RESOURCE],
      ),
    ).rejects.toMatchObject({
      code: '23P01',
      constraint: 'booking_no_overlap',
    });
  });

  it('still numbers new events after the old ones', async () => {
    const { rows } = await db!.query(
      `INSERT INTO outbox_events
         (resource_id, aggregate_type, aggregate_id, event_type, payload)
       VALUES ($1, 'booking', $2, 'booking.cancelled', '{}')
       RETURNING sequence::int`,
      [RESOURCE, BOOKING],
    );
    expect(rows).toEqual([{ sequence: 2 }]);
  });
});
