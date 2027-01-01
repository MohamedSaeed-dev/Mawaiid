import { Global, Module } from '@nestjs/common';
import { readSecrets, Secrets } from './secrets';

/** Gives every module the checked settings. */
@Global()
@Module({
  providers: [{ provide: Secrets, useFactory: () => readSecrets(process.env) }],
  exports: [Secrets],
})
export class SecretsModule {}
