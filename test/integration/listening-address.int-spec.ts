import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { bootstrap } from '../../src/bootstrap';
import { testDatabaseUrl } from './database';

/** Asks the operating system for a port that nothing uses. */
async function findFreePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function acceptsConnections(
  host: string,
  port: number,
): Promise<boolean> {
  const socket = connect({ host, port, timeout: 2000 });
  // An address that does not answer at all is not open either.
  socket.on('timeout', () => socket.destroy(new Error('No answer')));
  try {
    await once(socket, 'connect');
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

describe('Listening address', () => {
  let app: NestNodeApplication;
  let port: number;

  // Starts the application as main.ts does, settings included. It must not
  // publish, because other tests check the events in the same database.
  beforeAll(async () => {
    port = await findFreePort();
    process.env['DATABASE_URL'] = testDatabaseUrl();
    process.env['PORT'] = String(port);
    // It would take events from the real topic into the test database.
    process.env['BOOKING_HISTORY_CONSUMER'] = 'off';
    process.env['OUTBOX_PUBLISHER'] = 'off';
    // It would expire the holds of other tests in the same database.
    process.env['HOLD_EXPIRY'] = 'off';
    // It would collect and return the money of other tests.
    process.env['PAYMENT_RECONCILIATION'] = 'off';
    app = await bootstrap();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('is 127.0.0.1', () => {
    expect(app.getHttpServer().address()).toMatchObject({
      address: '127.0.0.1',
      port,
    });
  });

  it('accepts connections from the same machine', async () => {
    await expect(acceptsConnections('127.0.0.1', port)).resolves.toBe(true);
  });

  it('refuses connections to every network address of the machine', async () => {
    const addresses = Object.values(networkInterfaces())
      .flatMap((entries) => entries ?? [])
      // Link-local IPv6 addresses need the name of their interface.
      .filter(({ internal, scopeid }) => !internal && !scopeid)
      .map(({ address }) => address);
    const open: string[] = [];
    for (const address of addresses) {
      if (await acceptsConnections(address, port)) open.push(address);
    }
    expect(open).toEqual([]);
  });
});
