import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaModule } from './core/database/prisma.module';
import { SecretsModule } from './core/secrets/secrets.module';
import { MakeAdminError } from './modules/users/errors/make-admin.errors';
import { readAccountId } from './modules/users/rules/account-id-rules';
import { AdminsService } from './modules/users/services/admins.service';
import { UsersModule } from './modules/users/users.module';

/** Not AppModule, which would also start the jobs, the publisher and the consumer. */
@Module({ imports: [SecretsModule, PrismaModule, UsersModule] })
class MakeAdminModule {}

/**
 * Runs the command and returns its exit code. It is separate from
 * make-admin.main.ts so that a test can call it.
 */
export async function makeAdmin(args: readonly string[]): Promise<number> {
  try {
    const id = readAccountId(args);
    const app = await NestFactory.createApplicationContext(MakeAdminModule, {
      logger: ['error', 'warn'],
      // Otherwise Nest ends the process itself when the database is missing.
      abortOnError: false,
    });
    try {
      await app.get(AdminsService).add(id);
    } finally {
      await app.close();
    }
    console.log(`The account ${id} is an admin`);
    return 0;
  } catch (error) {
    console.error(error instanceof MakeAdminError ? error.message : error);
    return 1;
  }
}
