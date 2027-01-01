import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';

/** A saved resource, as Prisma returns it. */
export type Resource = Awaited<
  ReturnType<PrismaTransaction['orm']['public']['Resource']['create']>
>;
