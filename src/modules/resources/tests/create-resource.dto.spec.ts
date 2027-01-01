import {
  MAX_PRICE_MINOR,
  MAX_RESOURCE_NAME_LENGTH,
} from '../constants/resource.constants';
import { createResourceSchema } from '../dtos/create-resource.dto';

describe('createResourceSchema', () => {
  const body = { name: 'Court', priceMinor: 10000, currency: 'SAR' };

  it('removes spaces around the name', () => {
    expect(createResourceSchema.parse({ ...body, name: '  ملعب 1 ' })).toEqual({
      ...body,
      name: 'ملعب 1',
    });
  });

  it('accepts the longest name and the highest price', () => {
    const largest = {
      ...body,
      name: 'a'.repeat(MAX_RESOURCE_NAME_LENGTH),
      priceMinor: MAX_PRICE_MINOR,
    };
    expect(createResourceSchema.parse(largest)).toEqual(largest);
  });

  it.each([
    ['a missing name', { name: undefined }],
    ['a blank name', { name: '   ' }],
    ['a name that is not text', { name: 1 }],
    ['a long name', { name: 'a'.repeat(MAX_RESOURCE_NAME_LENGTH + 1) }],
    ['a null character', { name: 'a\u0000b' }],
    ['a missing price', { priceMinor: undefined }],
    ['a price of zero', { priceMinor: 0 }],
    ['a negative price', { priceMinor: -1 }],
    ['part of the smallest unit', { priceMinor: 10.5 }],
    ['a price that is text', { priceMinor: '10000' }],
    ['a price too large to save', { priceMinor: MAX_PRICE_MINOR + 1 }],
    ['a missing currency', { currency: undefined }],
    ['a lowercase currency', { currency: 'sar' }],
    ['a currency that is too long', { currency: 'SARS' }],
    ['an unknown field', { id: '1' }],
  ])('rejects %s', (_name, change) => {
    expect(createResourceSchema.safeParse({ ...body, ...change }).success).toBe(
      false,
    );
  });
});
