import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';

/** A saved payment, as Prisma returns it. */
export type Payment = Awaited<
  ReturnType<PrismaTransaction['orm']['public']['Payment']['create']>
>;
