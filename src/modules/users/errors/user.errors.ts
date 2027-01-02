/** Any reason why the account logic refuses a request. */
export abstract class UserError extends Error {}

/** There is an account with this email address already. */
export class EmailTakenError extends UserError {
  override readonly name = 'EmailTakenError';

  constructor() {
    // Without the address, because errors can be logged.
    super('There is an account with this email address already');
  }
}

/** Does not say which of the two was wrong. */
export class SignInFailedError extends UserError {
  override readonly name = 'SignInFailedError';

  constructor() {
    super('The email address or the password is wrong');
  }
}
