import { normalizeEmail } from '../rules/email-rules';

describe('normalizeEmail', () => {
  it.each(['sara@example.com', 'Sara@Example.COM', ' sara@example.com\n'])(
    'gives %j the same form',
    (email) => {
      expect(normalizeEmail(email)).toBe('sara@example.com');
    },
  );
});
