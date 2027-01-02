import { signInSchema } from '../dtos/sign-in.dto';
import { signUpSchema } from '../dtos/sign-up.dto';

describe('The bodies of sign-up and sign-in', () => {
  const email = 'sara@example.com';
  const password = 'correct horse battery';

  const fieldsRefused = (
    schema: typeof signUpSchema | typeof signInSchema,
    body: object,
  ) => schema.safeParse(body).error?.issues.map(({ path }) => path.join('.'));

  it.each([
    ['sign-up', signUpSchema],
    ['sign-in', signInSchema],
  ])('%s saves the address in lower case, without spaces', (_name, schema) => {
    expect(schema.parse({ email: ' Sara@Example.COM ', password })).toEqual({
      email,
      password,
    });
  });

  it.each([
    ['sign-up', signUpSchema],
    ['sign-in', signInSchema],
  ])('%s refuses an invalid address and a long password', (_name, schema) => {
    expect(fieldsRefused(schema, { email: 'sara', password })).toEqual([
      'email',
    ]);
    expect(
      fieldsRefused(schema, {
        email: `${'a'.repeat(60)}@${'b.'.repeat(100)}com`,
        password,
      }),
    ).toEqual(['email']);
    expect(fieldsRefused(schema, { email, password: 'a'.repeat(129) })).toEqual(
      ['password'],
    );
  });

  it('accepts passwords of 15 to 128 characters at sign-up, unchanged', () => {
    for (const valid of [' '.repeat(15), 'a'.repeat(128)]) {
      expect(signUpSchema.parse({ email, password: valid }).password).toBe(
        valid,
      );
    }
    expect(
      fieldsRefused(signUpSchema, { email, password: 'a'.repeat(14) }),
    ).toEqual(['password']);
  });

  it('accepts a short password at sign-in, where it is only wrong', () => {
    expect(signInSchema.parse({ email, password: 'short' }).password).toBe(
      'short',
    );
  });

  it('refuses a role at sign-up', () => {
    expect(
      signUpSchema.safeParse({ email, password, role: 'ADMIN' }).success,
    ).toBe(false);
  });
});
