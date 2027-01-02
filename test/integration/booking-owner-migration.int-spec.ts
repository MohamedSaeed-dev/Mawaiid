import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import { PrismaModule } from '../../src/core/database/prisma.module';
import { Secrets } from '../../src/core/secrets/secrets';
import { SecretsModule } from '../../src/core/secrets/secrets.module';
import { BookingsModule } from '../../src/modules/bookings/bookings.module';
import { HoldExpiryService } from '../../src/modules/bookings/services/hold-expiry.service';
import { PaymentReconciliationService } from '../../src/modules/bookings/services/payment-reconciliation.service';
import {
  createEmptyDatabase,
  dropDatabase,
  migrateDatabase,
  testDatabaseUrl,
} from './database';
import { testKafkaBrokers } from './kafka';

// The migration that gives every booking an owner, run on a database that has
// bookings from before accounts existed. Each test continues where the one
// before it stopped.
describe('booking owner migration', () => {
  const database = 'mawaiid_test_booking_owner_migration';
  const BEFORE = '20270102T1132_accounts';
  const MIGRATION = '20270102T1157_booking_owners';
  const PLACEHOLDER = {
    id: '00000000-0000-7000-8000-000000000000',
    email: 'bookings-without-owner@mawaiid.invalid',
    role: 'CUSTOMER',
  };
  let db: Client;

  beforeAll(async () => {
    await createEmptyDatabase(database);
    migrateDatabase(database, BEFORE);
    db = new Client({ connectionString: testDatabaseUrl(database) });
    await db.connect();
    await addOldBookings();
  });

  afterAll(async () => {
    await db?.end();
    await dropDatabase(database);
  });

  /** One booking an hour, each with a payment that the mock gateway knows. */
  const addOldBookings = (): Promise<unknown> =>
    db.query(`
      WITH resource AS (
        INSERT INTO resources (name, price_minor, currency)
        VALUES ('Court', 10000, 'SAR') RETURNING id
      ), old (hour, booking, payment, expires_in, key) AS (
        VALUES (1, 'PENDING', 'RESERVED', interval '10 minutes', uuidv7()),
               (2, 'PENDING', 'RESERVED', interval '-1 minute', uuidv7()),
               (3, 'CONFIRMED', 'RESERVED', NULL, NULL),
               (4, 'CANCELLED', 'COLLECTED', NULL, NULL)
      ), booked AS (
        INSERT INTO bookings (resource_id, starts_at, ends_at, status,
          expires_at, idempotency_key)
        SELECT resource.id, '2030-01-01T00:00Z'::timestamptz + hour * interval '1 hour',
          '2030-01-01T01:00Z'::timestamptz + hour * interval '1 hour',
          booking, now() + expires_in, key
        FROM resource, old RETURNING id, starts_at
      ), paid AS (
        INSERT INTO payments (booking_id, gateway, gateway_payment_id,
          amount_minor, currency, status, next_check_at)
        SELECT booked.id, 'mock', 'mock_' || booked.id, 10000, 'SAR', payment,
          now() - interval '1 second'
        FROM booked JOIN old
          ON starts_at = '2030-01-01T00:00Z'::timestamptz + hour * interval '1 hour'
        RETURNING gateway_payment_id, status
      )
      INSERT INTO mock_payments (id, status, amount_minor, currency)
      SELECT gateway_payment_id, status, 10000, 'SAR' FROM paid`);

  const readOld = async () =>
    (
      await db.query(
        `SELECT b.*, p.status AS payment FROM bookings b
         JOIN payments p ON p.booking_id = b.id ORDER BY b.starts_at`,
      )
    ).rows;

  it('changes nothing if somebody already has the address of the placeholder', async () => {
    await db.query(
      `INSERT INTO users (email, password_hash) VALUES ($1, 'theirs')`,
      [PLACEHOLDER.email],
    );
    const before = await readOld();

    expect(() => migrateDatabase(database, MIGRATION)).toThrow();

    expect(await readOld()).toEqual(before);
    await db.query('DELETE FROM users WHERE email = $1', [PLACEHOLDER.email]);
  });

  it('gives old bookings to the placeholder account and changes nothing else', async () => {
    const before = await readOld();
    expect(before).toHaveLength(4);

    migrateDatabase(database, MIGRATION);

    expect(await readOld()).toEqual(
      before.map((row) => ({ ...row, user_id: PLACEHOLDER.id })),
    );
    const { rows } = await db.query(
      'SELECT id, email, role FROM users WHERE id = $1',
      [PLACEHOLDER.id],
    );
    expect(rows).toEqual([PLACEHOLDER]);
  });

  it('lets the jobs finish the bookings of the placeholder account', async () => {
    jest.spyOn(Logger.prototype, 'log').mockReturnValue();
    // The application needs the newest schema.
    migrateDatabase(database);
    const moduleRef = await Test.createTestingModule({
      imports: [SecretsModule, PrismaModule, BookingsModule],
    })
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(
          3000,
          testDatabaseUrl(database),
          15,
          'mock',
          testKafkaBrokers(),
          false,
          false,
          true,
          true,
        ),
      )
      .compile();
    await moduleRef.init();
    try {
      await moduleRef.get(HoldExpiryService).expireOverdueHolds();
      // Expiring a hold plans the check of its payment for a minute later.
      await db.query(
        `UPDATE payments SET next_check_at = now() - interval '1 second'`,
      );
      await moduleRef.get(PaymentReconciliationService).reconcile();
    } finally {
      await moduleRef.close();
      jest.restoreAllMocks();
    }

    const after = await readOld();
    expect(after.map(({ status, payment }) => [status, payment])).toEqual([
      ['CONFIRMED', 'COLLECTED'],
      ['EXPIRED', 'RELEASED'],
      ['CONFIRMED', 'COLLECTED'],
      ['CANCELLED', 'REFUNDED'],
    ]);
  });

  it('adds no account to a database without bookings', async () => {
    // This database was empty when every migration ran.
    const empty = new Client({ connectionString: testDatabaseUrl() });
    await empty.connect();
    try {
      const { rows } = await empty.query(
        'SELECT id FROM users WHERE id = $1 OR email = $2',
        [PLACEHOLDER.id, PLACEHOLDER.email],
      );
      expect(rows).toEqual([]);
    } finally {
      await empty.end();
    }
  });
});
