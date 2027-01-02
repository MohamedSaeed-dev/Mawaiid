import { Client } from 'pg';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';

// The migration that adds the next check, run on a database that already has
// payments.
describe('payment checks migration', () => {
  const database = 'mawaiid_test_payment_checks_migration';
  const BEFORE = '20270102T1024_mock_payments';
  const MIGRATION = '20270102T1033_payment_checks';
  let db: Client | undefined;

  beforeAll(async () => {
    await createEmptyDatabase(database);
    migrateDatabase(database, BEFORE);
    db = new Client({ connectionString: testDatabaseUrl(database) });
    await db.connect();
  });

  afterAll(async () => {
    await db?.end();
    await dropDatabase(database);
  });

  it('makes every payment that is not final due at once', async () => {
    await db!.query(`
      WITH resource AS (
        INSERT INTO resources (name, price_minor, currency)
        VALUES ('Court', 10000, 'SAR') RETURNING id
      ), booking AS (
        INSERT INTO bookings (resource_id, starts_at, ends_at)
        SELECT id, '2030-01-01T10:00Z', '2030-01-01T11:00Z' FROM resource
        RETURNING id
      )
      INSERT INTO payments (booking_id, gateway, amount_minor, currency, status)
      SELECT booking.id, 'mock', 1, 'SAR', status
      FROM booking, unnest(ARRAY['PENDING', 'RESERVED', 'COLLECTED',
        'RELEASED', 'REFUNDED', 'FAILED']) AS status`);

    migrateDatabase(database, MIGRATION);

    const { rows } = await db!.query(
      `SELECT status, next_check_at <= now() AS due, check_attempts AS attempts
       FROM payments ORDER BY id`,
    );
    expect(rows).toEqual([
      { status: 'PENDING', due: true, attempts: 0 },
      { status: 'RESERVED', due: true, attempts: 0 },
      { status: 'COLLECTED', due: true, attempts: 0 },
      { status: 'RELEASED', due: null, attempts: 0 },
      { status: 'REFUNDED', due: null, attempts: 0 },
      { status: 'FAILED', due: null, attempts: 0 },
    ]);
  });
});
