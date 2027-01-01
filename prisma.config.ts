import 'dotenv/config';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/core/database/schema/*.prisma',
    output: './src/core/database/generated',
    migrations: { dir: './src/core/database/migrations' },
    db: {
      connection: process.env['DATABASE_URL']!,
    },
  }),
});
