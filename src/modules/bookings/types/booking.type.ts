import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';

/** A saved booking, as Prisma returns it. */
export type Booking = Awaited<
  ReturnType<PrismaTransaction['orm']['public']['Booking']['create']>
>;
