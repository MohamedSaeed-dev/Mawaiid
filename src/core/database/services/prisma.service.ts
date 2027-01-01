import {
  Injectable,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { Secrets } from '../../secrets/secrets';
import type { Contract } from '../generated/contract';
import contractJson from '../generated/contract.json';

const createClient = (url: string) =>
  postgres({ contract: contractFromJson<Contract>(contractJson), url });

/** The only way the application reaches PostgreSQL. */
@Injectable()
export class PrismaService implements OnModuleInit, OnApplicationShutdown {
  /** The typed Prisma client. It owns the connection pool. */
  readonly client: ReturnType<typeof createClient>;

  constructor(secrets: Secrets) {
    this.client = createClient(secrets.databaseUrl);
  }

  /** Stops the application from starting without its database. */
  async onModuleInit(): Promise<void> {
    await this.client.query(
      this.client.raw.sql`SELECT 1 AS ok`
        .returnsRow({ ok: 'pg/int4@1' })
        .build(),
    );
  }

  /** Runs after the HTTP server has closed, so requests can finish first. */
  async onApplicationShutdown(): Promise<void> {
    await this.client.close();
  }
}
