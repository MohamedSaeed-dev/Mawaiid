/** The kinds of constraint to look for, as pg_constraint.contype stores them. */
export enum ConstraintType {
  Exclusion = 'x',
  Unique = 'u',
}
