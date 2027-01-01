import type { PrismaTransaction } from './prisma-transaction.type';

/** Runs queries on the models, inside a transaction or without one. */
export type PrismaOrm = PrismaTransaction['orm'];
