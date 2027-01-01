import { Global, Module } from '@nestjs/common';
import { PrismaService } from './services/prisma.service';
import { SchemaCheckService } from './services/schema-check.service';

/**
 * Everything about Prisma is in this folder: the service, the schema, the
 * generated contract and the migrations.
 */
@Global()
@Module({
  providers: [PrismaService, SchemaCheckService],
  exports: [PrismaService, SchemaCheckService],
})
export class PrismaModule {}
