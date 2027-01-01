import { SqlQueryError } from '@prisma/orm-family-sql/errors';
import { databaseErrorCode, violatesConstraint } from '../database-error';

describe('database errors', () => {
  const overlap = new SqlQueryError('overlap', {
    sqlState: '23P01',
    constraint: 'booking_no_overlap',
  });

  it('reads the PostgreSQL code', () => {
    expect(databaseErrorCode(overlap)).toBe('23P01');
  });

  it('matches only the named constraint', () => {
    expect(violatesConstraint(overlap, 'booking_no_overlap')).toBe(true);
    expect(violatesConstraint(overlap, 'another_constraint')).toBe(false);
  });

  it.each([new Error('other'), undefined, 'text'])('ignores %p', (error) => {
    expect(databaseErrorCode(error)).toBeUndefined();
    expect(violatesConstraint(error, 'booking_no_overlap')).toBe(false);
  });
});
