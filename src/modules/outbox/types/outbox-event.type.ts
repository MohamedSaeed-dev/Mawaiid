import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';

/** A recorded event, as Prisma returns it. */
export type OutboxEvent = Awaited<
  ReturnType<PrismaTransaction['orm']['public']['OutboxEvent']['create']>
>;
