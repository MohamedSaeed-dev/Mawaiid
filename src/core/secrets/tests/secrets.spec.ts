import { readSecrets } from '../secrets';

const DATABASE_URL = 'postgresql://user:hunter2@localhost:5433/db';
const KAFKA_BROKERS = '127.0.0.1:9094';
/** The settings that have no default. */
const REQUIRED = { DATABASE_URL, KAFKA_BROKERS };

describe('readSecrets', () => {
  it('reads the settings', () => {
    expect(
      readSecrets({
        PORT: '4000',
        ...REQUIRED,
        BOOKING_HOLD_MINUTES: '30',
        PAYMENT_GATEWAY: 'mock',
        BOOKING_HISTORY_CONSUMER: 'off',
        OUTBOX_PUBLISHER: 'off',
        HOLD_EXPIRY: 'off',
        PAYMENT_RECONCILIATION: 'off',
      }),
    ).toEqual({
      port: 4000,
      databaseUrl: DATABASE_URL,
      bookingHoldMinutes: 30,
      paymentGateway: 'mock',
      kafkaBrokers: [KAFKA_BROKERS],
      bookingHistoryConsumer: false,
      outboxPublisher: false,
      holdExpiry: false,
      paymentReconciliation: false,
    });
  });

  it('uses port 3000 by default', () => {
    expect(readSecrets(REQUIRED).port).toBe(3000);
  });

  it.each(['abc', '0', '70000', '80.5', ''])('rejects port "%s"', (PORT) => {
    expect(() => readSecrets({ ...REQUIRED, PORT })).toThrow('PORT');
  });

  it('holds a booking for 15 minutes by default', () => {
    expect(readSecrets(REQUIRED).bookingHoldMinutes).toBe(15);
  });

  it.each(['abc', '0', '1441', '1.5', ''])(
    'rejects a hold of "%s" minutes',
    (BOOKING_HOLD_MINUTES) => {
      expect(() => readSecrets({ ...REQUIRED, BOOKING_HOLD_MINUTES })).toThrow(
        'BOOKING_HOLD_MINUTES',
      );
    },
  );

  it('uses the mock gateway by default', () => {
    expect(readSecrets(REQUIRED).paymentGateway).toBe('mock');
  });

  it.each(['', 'Mock', 'other'])(
    'rejects payment gateway "%s"',
    (PAYMENT_GATEWAY) => {
      expect(() => readSecrets({ ...REQUIRED, PAYMENT_GATEWAY })).toThrow(
        'PAYMENT_GATEWAY must be one of: mock',
      );
    },
  );

  it.each([undefined, '', 'mysql://localhost/db'])(
    'rejects database address %p',
    (url) => {
      expect(() => readSecrets({ ...REQUIRED, DATABASE_URL: url })).toThrow(
        'DATABASE_URL',
      );
    },
  );

  it('reads several Kafka addresses', () => {
    expect(
      readSecrets({ ...REQUIRED, KAFKA_BROKERS: 'one:9092, two:9093' })
        .kafkaBrokers,
    ).toEqual(['one:9092', 'two:9093']);
  });

  it.each([
    undefined,
    '',
    'localhost',
    'host:0',
    'host:70000',
    'one:9092,',
    'kafka://host:9092',
  ])('rejects Kafka addresses %p', (brokers) => {
    expect(() => readSecrets({ ...REQUIRED, KAFKA_BROKERS: brokers })).toThrow(
      'KAFKA_BROKERS',
    );
  });

  it('fills the booking history by default', () => {
    expect(readSecrets(REQUIRED).bookingHistoryConsumer).toBe(true);
  });

  it.each(['', 'true', 'OFF'])(
    'rejects booking history consumer "%s"',
    (BOOKING_HISTORY_CONSUMER) => {
      expect(() =>
        readSecrets({ ...REQUIRED, BOOKING_HISTORY_CONSUMER }),
      ).toThrow('BOOKING_HISTORY_CONSUMER');
    },
  );

  it('publishes events by default', () => {
    expect(readSecrets(REQUIRED).outboxPublisher).toBe(true);
  });

  it.each(['', 'ON', 'false'])(
    'rejects "%s" for the publisher',
    (OUTBOX_PUBLISHER) => {
      expect(() => readSecrets({ ...REQUIRED, OUTBOX_PUBLISHER })).toThrow(
        'OUTBOX_PUBLISHER must be on or off',
      );
    },
  );

  it('expires holds by default', () => {
    expect(readSecrets(REQUIRED).holdExpiry).toBe(true);
  });

  it.each(['', 'ON', 'false'])(
    'rejects "%s" for expiring holds',
    (HOLD_EXPIRY) => {
      expect(() => readSecrets({ ...REQUIRED, HOLD_EXPIRY })).toThrow(
        'HOLD_EXPIRY must be on or off',
      );
    },
  );

  it('reconciles payments by default', () => {
    expect(readSecrets(REQUIRED).paymentReconciliation).toBe(true);
  });

  it.each(['', 'ON', 'false'])(
    'rejects "%s" for reconciling payments',
    (PAYMENT_RECONCILIATION) => {
      expect(() =>
        readSecrets({ ...REQUIRED, PAYMENT_RECONCILIATION }),
      ).toThrow('PAYMENT_RECONCILIATION must be on or off');
    },
  );

  it('reports every problem without printing values', () => {
    const read = () =>
      readSecrets({ PORT: 'x', DATABASE_URL: 'mysql://user:hunter2@host/db' });
    expect(read).toThrow(/PORT.*DATABASE_URL.*KAFKA_BROKERS/);
    expect(read).not.toThrow('hunter2');
  });
});
