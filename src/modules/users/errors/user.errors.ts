/** There is an account with this email address already. */
export class EmailTakenError extends Error {
  override readonly name = 'EmailTakenError';

  constructor() {
    // Without the address, because errors can be logged.
    super('There is an account with this email address already');
  }
}
