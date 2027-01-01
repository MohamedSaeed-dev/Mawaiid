/** Integration tests run in their own database, never the development one. */
export const testDatabaseName = 'mawaiid_test';

export function adminDatabaseUrl(): string {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL is not set: copy .env.example to .env');
  }
  return url;
}

export function testDatabaseUrl(): string {
  const url = new URL(adminDatabaseUrl());
  url.pathname = `/${testDatabaseName}`;
  return url.toString();
}
