import type { ConstraintType } from '../enums/constraint-type.enum';

/** A constraint that the application cannot run safely without. */
export interface RequiredConstraint {
  /** A table in the public schema. */
  table: string;
  name: string;
  type: ConstraintType;
}
