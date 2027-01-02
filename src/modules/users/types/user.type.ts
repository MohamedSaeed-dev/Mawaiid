import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';

type SavedUser = Awaited<
  ReturnType<PrismaTransaction['orm']['public']['User']['create']>
>;

/** What the application may know about an account. Never its password hash. */
export type User = Pick<SavedUser, 'id' | 'email' | 'role'>;
