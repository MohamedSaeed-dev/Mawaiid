import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { PaymentRefusedError } from '../../src/modules/payments/errors/payment.errors';
import { MockPaymentGateway } from '../../src/modules/payments/services/mock-payment-gateway.service';
import {
  type PaymentGatewayFixture,
  testPaymentGateway,
} from '../../src/modules/payments/tests/payment-gateway.contract';
import { testDatabaseUrl } from './database';
import { testKafkaBrokers } from './kafka';

describe('MockPaymentGateway', () => {
  const secrets = new Secrets(
    3000,
    testDatabaseUrl(),
    15,
    'mock',
    testKafkaBrokers(),
  );
  const prisma = new PrismaService(secrets);

  afterAll(async () => {
    await prisma.onApplicationShutdown();
  });

  const createFixture = (
    statusWhenPaid: PaymentGatewayFixture['statusWhenPaid'],
  ): PaymentGatewayFixture => {
    const gateway = new MockPaymentGateway(prisma);
    const statuses = {
      'has not paid': 'PENDING',
      pays: statusWhenPaid,
      'is declined': 'FAILED',
    } as const;
    return {
      gateway,
      customer: (id, action) => gateway.simulate(id, statuses[action]),
      statusWhenPaid,
      neverAnswers: null,
    };
  };

  describe('as a gateway that reserves first', () => {
    testPaymentGateway(() => createFixture('RESERVED'));
  });

  describe('as a gateway that charges at once', () => {
    testPaymentGateway(() => createFixture('COLLECTED'));
  });

  const gateway = new MockPaymentGateway(prisma);
  const payment = () => ({
    paymentId: randomUUID(),
    amountMinor: 10000,
    currency: 'SAR',
  });
  const TIMES = 20;
  const statusOf = async (id: string) => (await gateway.read(id)).status;

  it('reserves every payment as soon as it starts', async () => {
    expect(await statusOf(await gateway.start(payment()))).toBe('RESERVED');
  });

  it.each([{ amountMinor: 1 }, { currency: 'USD' }])(
    'refuses to start the same payment with %p',
    async (change) => {
      const first = payment();
      await gateway.start(first);
      await expect(gateway.start({ ...first, ...change })).rejects.toThrow(
        PaymentRefusedError,
      );
    },
  );

  it('remembers a payment after a restart, and in a second instance', async () => {
    const id = await gateway.start(payment());
    await gateway.collect(id);

    // Its own connections and nothing in memory, as after a restart.
    const otherPrisma = new PrismaService(secrets);
    try {
      const other = new MockPaymentGateway(otherPrisma);
      expect(await other.read(id)).toEqual({
        status: 'COLLECTED',
        amountMinor: 10000,
        currency: 'SAR',
      });
      expect(await other.giveBack(id)).toBe('REFUNDED');
    } finally {
      await otherPrisma.onApplicationShutdown();
    }
    expect(await statusOf(id)).toBe('REFUNDED');
  });

  it('starts one payment for simultaneous requests', async () => {
    const same = payment();
    const ids = await Promise.all(
      Array.from({ length: TIMES }, () => gateway.start(same)),
    );
    expect(new Set(ids).size).toBe(1);
  });

  it('always returns the money when collecting and giving back meet', async () => {
    const outcomes = await Promise.all(
      Array.from({ length: TIMES }, async () => {
        const id = await gateway.start(payment());
        const [collected, returned] = await Promise.allSettled([
          gateway.collect(id),
          gateway.giveBack(id),
        ]);
        return { id, collected, returned };
      }),
    );
    for (const { id, collected, returned } of outcomes) {
      // Collecting either came first and was refunded, or was refused.
      const expected =
        collected.status === 'fulfilled' ? 'REFUNDED' : 'RELEASED';
      expect(returned).toEqual({ status: 'fulfilled', value: expected });
      expect(await statusOf(id)).toBe(expected);
    }
  });
});
