import type { PostgresTransactionContext } from '@prisma/orm-postgres/runtime';
import type { Contract } from '../generated/contract';

/** What a transaction callback receives to run its queries. */
export type PrismaTransaction = PostgresTransactionContext<Contract>;
