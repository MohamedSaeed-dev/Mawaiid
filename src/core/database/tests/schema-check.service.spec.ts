import { ConstraintType } from '../enums/constraint-type.enum';
import type { RequiredConstraint } from '../interfaces/required-constraint.interface';
import type { PrismaService } from '../services/prisma.service';
import { SchemaCheckService } from '../services/schema-check.service';

// How found and required constraints are compared. The catalog query itself is
// tested against PostgreSQL in test/integration.
describe('SchemaCheckService', () => {
  const query = jest.fn();
  const sql = () => ({ returnsRow: () => ({ build: () => ({}) }) });
  const service = new SchemaCheckService({
    client: { query, raw: { sql } },
  } as unknown as PrismaService);

  const noOverlap: RequiredConstraint = {
    table: 'visit',
    name: 'visit_no_overlap',
    type: ConstraintType.Exclusion,
  };
  const uniqueKey: RequiredConstraint = {
    table: 'visit',
    name: 'visit_key',
    type: ConstraintType.Unique,
  };
  const check = () => service.assertConstraintsExist([noOverlap, uniqueKey]);

  it('accepts a database that has every constraint', async () => {
    const other = { table: 'visit', name: 'visit_pkey', type: 'p' };
    query.mockResolvedValue([other, uniqueKey, noOverlap]);
    await expect(check()).resolves.toBeUndefined();
  });

  it('names only the constraint that is missing', async () => {
    query.mockResolvedValue([uniqueKey]);
    await expect(check()).rejects.toThrow(
      'The database is missing required constraints: ' +
        'visit_no_overlap (exclusion constraint on public.visit). ' +
        'Create the database with migrations only.',
    );
  });

  it('names every missing constraint in one error', async () => {
    query.mockResolvedValue([]);
    await expect(check()).rejects.toThrow(
      'visit_no_overlap (exclusion constraint on public.visit), ' +
        'visit_key (unique constraint on public.visit)',
    );
  });

  it.each([
    ['type', { ...noOverlap, type: ConstraintType.Unique }],
    ['table', { ...noOverlap, table: 'another' }],
  ])('refuses the right name with another %s', async (_field, found) => {
    query.mockResolvedValue([found, uniqueKey]);
    await expect(check()).rejects.toThrow('visit_no_overlap');
  });
});
