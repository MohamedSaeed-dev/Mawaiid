import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';
import { AppModule } from './app.module';
import { LISTEN_ADDRESS } from './common/constants/server.constants';
import { Secrets } from './core/secrets/secrets';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, new NodeAdapter());
  app.enableShutdownHooks();
  await app.listen(app.get(Secrets).port, LISTEN_ADDRESS);
}
void bootstrap();
