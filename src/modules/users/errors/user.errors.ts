/** Any reason why the account logic refuses a request. */
export abstract class UserError extends Error {}

export class EmailTakenError extends UserError {
  constructor(readonly email: string) {
    super('The email address already has an account');
  }
}

/** Says nothing about which of the two was wrong. */
export class SignInFailedError extends UserError {
  constructor() {
    super('The email or the password is wrong');
  }
}
