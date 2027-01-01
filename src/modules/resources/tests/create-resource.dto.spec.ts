import { MAX_RESOURCE_NAME_LENGTH } from '../constants/resource.constants';
import { createResourceSchema } from '../dtos/create-resource.dto';

describe('createResourceSchema', () => {
  it('removes spaces around the name', () => {
    expect(createResourceSchema.parse({ name: '  ملعب 1 ' })).toEqual({
      name: 'ملعب 1',
    });
  });

  it('accepts the longest name', () => {
    const name = 'a'.repeat(MAX_RESOURCE_NAME_LENGTH);
    expect(createResourceSchema.parse({ name })).toEqual({ name });
  });

  it.each([
    ['a missing name', {}],
    ['a blank name', { name: '   ' }],
    ['a name that is not text', { name: 1 }],
    ['a long name', { name: 'a'.repeat(MAX_RESOURCE_NAME_LENGTH + 1) }],
    ['a null character', { name: 'a\u0000b' }],
    ['an unknown field', { name: 'Court', id: '1' }],
  ])('rejects %s', (_name, body) => {
    expect(createResourceSchema.safeParse(body).success).toBe(false);
  });
});
