/**
 * The form in which an address is saved and looked up, so that one address has
 * one account however it is typed.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
