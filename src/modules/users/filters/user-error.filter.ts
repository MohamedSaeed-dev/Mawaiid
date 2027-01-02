import { type ArgumentsHost, Catch } from '@nestjs/common';
import { ErrorCode } from '../../../common/enums/error-code.enum';
import { ApiException } from '../../../common/errors/api.exception';
import { ErrorEnvelopeFilter } from '../../../common/filters/error-envelope.filter';
import {
  EmailTakenError,
  SignInFailedError,
  UserError,
} from '../errors/user.errors';

/** Turns the errors of the account logic into HTTP answers. */
@Catch(UserError)
export class UserErrorFilter extends ErrorEnvelopeFilter {
  override catch(error: UserError, host: ArgumentsHost): void {
    super.catch(this.translate(error), host);
  }

  private translate(error: UserError): Error {
    const { message } = error;
    if (error instanceof EmailTakenError) {
      return new ApiException({
        success: false,
        statusCode: 409,
        error: {
          code: ErrorCode.EmailTaken,
          message,
          details: { email: error.email },
        },
      });
    }
    if (error instanceof SignInFailedError) {
      return new ApiException({
        success: false,
        statusCode: 401,
        error: { code: ErrorCode.SignInFailed, message, details: null },
      });
    }
    return error;
  }
}
