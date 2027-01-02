import { InvalidAccountIdError } from '../errors/make-admin.errors';
import { readAccountId } from '../rules/account-id-rules';

const id = '0197a000-0000-7000-8000-00000000000a';

describe('readAccountId', () => {
  it('returns the id', () => {
    expect(readAccountId([id])).toBe(id);
  });

  it.each([
    ['nothing', []],
    ['an email address', ['someone@example.com']],
    ['an id that is not complete', [id.slice(0, -1)]],
    ['an empty id', ['']],
    ['two ids', [id, id]],
  ])('refuses %s', (_name, args) => {
    expect(() => readAccountId(args)).toThrow(InvalidAccountIdError);
  });
});
