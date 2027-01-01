import { readSecrets } from '../secrets';

const DATABASE_URL = 'postgresql://user:hunter2@localhost:5433/db';

describe('readSecrets', () => {
  it('reads the settings', () => {
    expect(
      readSecrets({
        PORT: '4000',
        DATABASE_URL,
        BOOKING_HOLD_MINUTES: '30',
        PAYMENT_GATEWAY: 'mock',
      }),
    ).toEqual({
      port: 4000,
      databaseUrl: DATABASE_URL,
      bookingHoldMinutes: 30,
      paymentGateway: 'mock',
    });
  });

  it('uses port 3000 by default', () => {
    expect(readSecrets({ DATABASE_URL }).port).toBe(3000);
  });

  it.each(['abc', '0', '70000', '80.5', ''])('rejects port "%s"', (PORT) => {
    expect(() => readSecrets({ PORT, DATABASE_URL })).toThrow('PORT');
  });

  it('holds a booking for 15 minutes by default', () => {
    expect(readSecrets({ DATABASE_URL }).bookingHoldMinutes).toBe(15);
  });

  it.each(['abc', '0', '1441', '1.5', ''])(
    'rejects a hold of "%s" minutes',
    (BOOKING_HOLD_MINUTES) => {
      expect(() => readSecrets({ DATABASE_URL, BOOKING_HOLD_MINUTES })).toThrow(
        'BOOKING_HOLD_MINUTES',
      );
    },
  );

  it('uses the mock gateway by default', () => {
    expect(readSecrets({ DATABASE_URL }).paymentGateway).toBe('mock');
  });

  it.each(['', 'Mock', 'other'])(
    'rejects payment gateway "%s"',
    (PAYMENT_GATEWAY) => {
      expect(() => readSecrets({ DATABASE_URL, PAYMENT_GATEWAY })).toThrow(
        'PAYMENT_GATEWAY must be one of: mock',
      );
    },
  );

  it.each([undefined, '', 'mysql://localhost/db'])(
    'rejects database address %p',
    (url) => {
      expect(() => readSecrets({ DATABASE_URL: url })).toThrow('DATABASE_URL');
    },
  );

  it('reports every problem without printing values', () => {
    const read = () =>
      readSecrets({ PORT: 'x', DATABASE_URL: 'mysql://user:hunter2@host/db' });
    expect(read).toThrow(/PORT.*DATABASE_URL/);
    expect(read).not.toThrow('hunter2');
  });
});
