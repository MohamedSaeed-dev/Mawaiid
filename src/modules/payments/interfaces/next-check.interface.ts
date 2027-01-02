/** When to check a payment again. */
export interface NextCheck {
  /** From now. Null means that nothing is left to check. */
  delayMs: number | null;
  /** How many checks in a row could not finish. */
  attempts: number;
}
