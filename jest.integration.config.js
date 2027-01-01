/**
 * Integration tests. They need the docker compose services to be running.
 * @type {import('jest').Config}
 */
module.exports = {
  ...require('./jest.config'),
  roots: ['<rootDir>/test/integration'],
  testRegex: '\\.int-spec\\.ts$',
  globalSetup: '<rootDir>/test/integration/global-setup.ts',
  setupFiles: ['dotenv/config'],
  testTimeout: 30000,
};
