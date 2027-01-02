import type { PrismaTransaction } from '../../database/types/prisma-transaction.type';

/** A saved session, as Prisma returns it. */
export type SessionRow = Awaited<
  ReturnType<PrismaTransaction['orm']['public']['Session']['create']>
>;
