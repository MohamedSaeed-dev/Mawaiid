import { PaymentRefusedError } from '../errors/payment.errors';
import { MockPaymentGateway } from '../services/mock-payment-gateway.service';
import {
  type PaymentGatewayFixture,
  testPaymentGateway,
} from './payment-gateway.contract';

describe('MockPaymentGateway', () => {
  const createFixture = (
    statusWhenPaid: PaymentGatewayFixture['statusWhenPaid'],
  ): PaymentGatewayFixture => {
    const gateway = new MockPaymentGateway();
    const statuses = {
      'has not paid': 'PENDING',
      pays: statusWhenPaid,
      'is declined': 'FAILED',
    } as const;
    return {
      gateway,
      customer: async (id, action) => gateway.simulate(id, statuses[action]),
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

  const payment = { paymentId: 'id', amountMinor: 10000, currency: 'SAR' };

  it('reserves every payment as soon as it starts', async () => {
    const gateway = new MockPaymentGateway();
    const id = await gateway.start(payment);
    expect((await gateway.read(id)).status).toBe('RESERVED');
  });

  it.each([{ amountMinor: 1 }, { currency: 'USD' }])(
    'refuses to start the same payment with %p',
    async (change) => {
      const gateway = new MockPaymentGateway();
      await gateway.start(payment);
      await expect(gateway.start({ ...payment, ...change })).rejects.toThrow(
        PaymentRefusedError,
      );
    },
  );
});
