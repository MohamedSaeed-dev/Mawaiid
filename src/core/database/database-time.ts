import type { PrismaTransaction } from './types/prisma-transaction.type';

/**
 * The database's clock, so that every application server agrees. Unlike
 * now(), clock_timestamp() includes the time spent waiting for a lock.
 */
export async function databaseTime(
  database: Pick<PrismaTransaction, 'query' | 'raw'>,
): Promise<Date> {
  const [row] = await database.query(
    database.raw.sql`SELECT clock_timestamp()::timestamptz(3) AS now`
      .returnsRow({ now: 'pg/timestamptz-date@1' })
      .build(),
  );
  return row!.now;
}
