import { PAYMENT_GATEWAY_NAMES } from '../../common/constants/payment-gateway.constants';
import type { PaymentGatewayName } from '../../common/types/payment-gateway-name.type';

/** The settings the application reads from its environment. */
export class Secrets {
  constructor(
    readonly port: number,
    readonly databaseUrl: string,
    /** How long an unpaid booking keeps its time. */
    readonly bookingHoldMinutes: number,
    /** Which gateway handles new payments. */
    readonly paymentGateway: PaymentGatewayName,
    /** The addresses of the Kafka brokers, each as host:port. */
    readonly kafkaBrokers: readonly string[],
    /**
     * Whether this instance fills the history of each booking. It is off unless
     * asked for, so that a test never takes events from the real topic.
     */
    readonly bookingHistoryConsumer = false,
    /** Whether this instance sends recorded events to Kafka. */
    readonly outboxPublisher = false,
    /** Whether this instance expires the holds that nobody competes for. */
    readonly holdExpiry = false,
    /** Whether this instance confirms paid holds, and collects and returns money. */
    readonly paymentReconciliation = false,
  ) {}
}

function isBrokerAddress(address: string): boolean {
  const port = Number(/^[^\s:/]+:(\d{1,5})$/.exec(address)?.[1]);
  return port >= 1 && port <= 65535;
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

  const bookingHoldMinutes = Number(env['BOOKING_HOLD_MINUTES'] ?? 15);
  if (
    !Number.isInteger(bookingHoldMinutes) ||
    bookingHoldMinutes < 1 ||
    bookingHoldMinutes > 1440
  ) {
    problems.push('BOOKING_HOLD_MINUTES must be a whole number from 1 to 1440');
  }

  const gatewayName = env['PAYMENT_GATEWAY'] ?? 'mock';
  const paymentGateway = PAYMENT_GATEWAY_NAMES.find(
    (name) => name === gatewayName,
  );
  if (!paymentGateway) {
    problems.push(
      `PAYMENT_GATEWAY must be one of: ${PAYMENT_GATEWAY_NAMES.join(', ')}`,
    );
  }

  const kafkaBrokers = (env['KAFKA_BROKERS'] ?? '')
    .split(',')
    .map((address) => address.trim());
  if (!kafkaBrokers.every(isBrokerAddress)) {
    problems.push('KAFKA_BROKERS must be a comma-separated list of host:port');
  }

  const historyConsumer = env['BOOKING_HISTORY_CONSUMER'] ?? 'on';
  if (!['on', 'off'].includes(historyConsumer)) {
    problems.push('BOOKING_HISTORY_CONSUMER must be on or off');
  }

  const publisher = env['OUTBOX_PUBLISHER'] ?? 'on';
  if (publisher !== 'on' && publisher !== 'off') {
    problems.push('OUTBOX_PUBLISHER must be on or off');
  }

  const holdExpiry = env['HOLD_EXPIRY'] ?? 'on';
  if (holdExpiry !== 'on' && holdExpiry !== 'off') {
    problems.push('HOLD_EXPIRY must be on or off');
  }

  const reconciliation = env['PAYMENT_RECONCILIATION'] ?? 'on';
  if (reconciliation !== 'on' && reconciliation !== 'off') {
    problems.push('PAYMENT_RECONCILIATION must be on or off');
  }

  // Names the settings but never prints their values, which may be secret.
  if (problems.length > 0 || !paymentGateway) {
    throw new Error(`Invalid environment: ${problems.join('; ')}`);
  }
  return new Secrets(
    port,
    databaseUrl,
    bookingHoldMinutes,
    paymentGateway,
    kafkaBrokers,
    historyConsumer === 'on',
    publisher === 'on',
    holdExpiry === 'on',
    reconciliation === 'on',
  );
}
