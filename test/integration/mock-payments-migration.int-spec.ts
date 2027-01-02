import { Client } from 'pg';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';

// The migration that gives the mock gateway its table, run on a database that
// already has payments.
describe('mock payments migration', () => {
  const database = 'mawaiid_test_mock_payments_migration';
  const BEFORE = '20270102T1017_plural_table_names';
  const MIGRATION = '20270102T1024_mock_payments';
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

  it('gives the mock the payments that started there', async () => {
    await db!.query(`
      WITH resource AS (
        INSERT INTO resources (name, price_minor, currency)
        VALUES ('Court', 10000, 'SAR') RETURNING id
      ), booking AS (
        INSERT INTO bookings (resource_id, starts_at, ends_at)
        SELECT id, '2030-01-01T10:00Z', '2030-01-01T11:00Z' FROM resource
        RETURNING id
      )
      INSERT INTO payments
        (booking_id, gateway, gateway_payment_id, status, amount_minor, currency)
      SELECT booking.id, payment.* FROM booking, (VALUES
        ('mock', 'started', 'PENDING', 1, 'SAR'),
        ('mock', 'reserved', 'RESERVED', 2, 'SAR'),
        ('mock', 'collected', 'COLLECTED', 3, 'USD'),
        ('mock', 'refunded', 'REFUNDED', 4, 'SAR'),
        ('mock', NULL, 'PENDING', 5, 'SAR'),
        ('other', 'elsewhere', 'RESERVED', 6, 'SAR')
      ) AS payment`);

    migrateDatabase(database, MIGRATION);

    const { rows } = await db!.query(
      `SELECT id, status, amount_minor, currency FROM mock_payments
       ORDER BY amount_minor`,
    );
    expect(rows).toEqual([
      // The mock reserves a payment as soon as it starts.
      { id: 'started', status: 'RESERVED', amount_minor: 1, currency: 'SAR' },
      { id: 'reserved', status: 'RESERVED', amount_minor: 2, currency: 'SAR' },
      {
        id: 'collected',
        status: 'COLLECTED',
        amount_minor: 3,
        currency: 'USD',
      },
      { id: 'refunded', status: 'REFUNDED', amount_minor: 4, currency: 'SAR' },
    ]);
  });
});
