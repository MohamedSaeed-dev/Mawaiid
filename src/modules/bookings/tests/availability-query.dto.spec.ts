import { availabilityQuerySchema } from '../dtos/availability-query.dto';

describe('availabilityQuerySchema', () => {
  const query = {
    from: '2030-01-01T00:00:00+03:00',
    to: '2030-01-31T21:00:00Z',
  };

  it('accepts a window of exactly 31 days', () => {
    expect(availabilityQuerySchema.parse(query)).toEqual({
      from: new Date('2029-12-31T21:00:00Z'),
      to: new Date('2030-01-31T21:00:00Z'),
    });
  });

  it.each([
    ['a longer window', { to: '2030-01-31T21:00:00.001Z' }, 'to'],
    ['an empty window', { to: query.from }, 'to'],
    ['an end before the start', { to: '2029-01-01T00:00:00Z' }, 'to'],
    ['a missing start', { from: undefined }, 'from'],
    ['a time without an offset', { from: '2030-01-01T00:00:00' }, 'from'],
    ['a repeated parameter', { from: [query.from, query.from] }, 'from'],
  ])('rejects %s', (_name, change, field) => {
    const result = availabilityQuerySchema.safeParse({ ...query, ...change });
    expect(result.error?.issues.map(({ path }) => path)).toEqual([[field]]);
  });
});
