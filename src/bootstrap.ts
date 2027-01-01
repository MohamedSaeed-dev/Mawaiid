import { NestFactory } from '@nestjs/core';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { AppModule } from './app.module';
import { LISTEN_ADDRESS } from './common/constants/server.constants';
import { Secrets } from './core/secrets/secrets';

/** Starts the API. It is separate from main.ts so that a test can call it. */
export async function bootstrap(): Promise<NestNodeApplication> {
  const app = await NestFactory.create<NestNodeApplication>(
    AppModule,
    new NodeAdapter(),
  );
  app.enableShutdownHooks();
  await app.listen(app.get(Secrets).port, LISTEN_ADDRESS);
  return app;
}
