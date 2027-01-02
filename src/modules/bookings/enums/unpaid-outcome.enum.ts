/** What became of a booking whose money could not be collected. */
export enum UnpaidOutcome {
  Cancelled = 'CANCELLED',
  /** It had already ended, so collecting was no longer needed. */
  AlreadyEnded = 'ALREADY_ENDED',
  /** It has started, so it stays, and a person must settle it. */
  Started = 'STARTED',
  /** Its money was collected after all, or belongs to another payment. */
  Paid = 'PAID',
}
