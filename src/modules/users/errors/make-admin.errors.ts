/** A reason why the make-admin command changed nothing. */
export abstract class MakeAdminError extends Error {}

/** The command was not given exactly one account id. */
export class InvalidAccountIdError extends MakeAdminError {
  constructor() {
    super(
      'Give one account id, as GET /auth/me shows it: npm run user:make-admin -- <account id>',
    );
  }
}
