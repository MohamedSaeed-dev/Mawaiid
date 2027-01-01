import { ConstraintType } from '../enums/constraint-type.enum';
import type { RequiredConstraint } from '../interfaces/required-constraint.interface';

const typeNames: Record<ConstraintType, string> = {
  [ConstraintType.Exclusion]: 'exclusion',
  [ConstraintType.Unique]: 'unique',
};

/** The database lacks constraints that the application relies on. */
export class MissingConstraintsError extends Error {
  constructor(missing: readonly RequiredConstraint[]) {
    const list = missing
      .map(
        ({ table, name, type }) =>
          `${name} (${typeNames[type]} constraint on public.${table})`,
      )
      .join(', ');
    super(
      `The database is missing required constraints: ${list}. ` +
        'Create the database with migrations only.',
    );
    this.name = 'MissingConstraintsError';
  }
}
