/** The settings the application reads from its environment. */
export class Secrets {
  constructor(
    readonly port: number,
    readonly databaseUrl: string,
  ) {}
}

/** Reads and checks every setting, and reports all problems at once. */
export function readSecrets(env: NodeJS.ProcessEnv): Secrets {
  const problems: string[] = [];

  const port = Number(env['PORT'] ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    problems.push('PORT must be a whole number from 1 to 65535');
  }

  const databaseUrl = env['DATABASE_URL'] ?? '';
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    problems.push('DATABASE_URL must be a postgresql:// address');
  }

  // Names the settings but never prints their values, which may be secret.
  if (problems.length > 0) {
    throw new Error(`Invalid environment: ${problems.join('; ')}`);
  }
  return new Secrets(port, databaseUrl);
}
