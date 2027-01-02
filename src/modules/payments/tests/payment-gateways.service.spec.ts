import type { PrismaService } from '../../../core/database/services/prisma.service';
import { Secrets } from '../../../core/secrets/secrets';
import { MockPaymentGateway } from '../services/mock-payment-gateway.service';
import { PaymentGatewaysService } from '../services/payment-gateways.service';

describe('PaymentGatewaysService', () => {
  const mock = new MockPaymentGateway({} as PrismaService);
  const gateways = new PaymentGatewaysService(
    new Secrets(3000, 'postgresql://unused.test/db', 15, 'mock', [
      '127.0.0.1:1',
    ]),
    mock,
  );

  it('uses the gateway from the settings for new payments', () => {
    expect(gateways.current).toBe(mock);
  });

  it('finds the gateway of a saved payment by its name', () => {
    expect(gateways.named('mock')).toBe(mock);
  });

  it.each(['unknown', 'toString'])('refuses the name "%s"', (name) => {
    expect(() => gateways.named(name)).toThrow(
      `There is no payment gateway "${name}"`,
    );
  });
});
