import {
  type ArgumentsHost,
  Catch,
  HttpException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';
import { ErrorCode } from '../enums/error-code.enum';
import { ApiException } from '../errors/api.exception';

/** Puts every error that reaches the HTTP layer into the envelope. */
@Catch()
export class ErrorEnvelopeFilter extends BaseExceptionFilter {
  private readonly log = new Logger(ErrorEnvelopeFilter.name);

  override catch(error: unknown, host: ArgumentsHost): void {
    super.catch(this.toApiException(error, host), host);
  }

  private toApiException(error: unknown, host: ArgumentsHost): ApiException {
    if (error instanceof ApiException) return error;

    const { status, message } = this.describe(error);
    if (status === 400) {
      return new ApiException({
        success: false,
        statusCode: 400,
        error: {
          code: ErrorCode.InvalidRequest,
          message,
          details: { fields: [] },
        },
      });
    }
    if (status === 401) {
      return new ApiException({
        success: false,
        statusCode: 401,
        error: {
          code: ErrorCode.SignInRequired,
          message: 'Sign in to do this',
          details: null,
        },
      });
    }
    if (status === 403) {
      return new ApiException({
        success: false,
        statusCode: 403,
        error: {
          code: ErrorCode.NotAllowed,
          message: 'Your account may not do this',
          details: null,
        },
      });
    }
    if (status === 404) {
      const { method, url } = host.switchToHttp().getRequest<NodeRequest>();
      const path = url?.split('?')[0];
      return new ApiException({
        success: false,
        statusCode: 404,
        error: {
          code: ErrorCode.NotFound,
          message: 'The route does not exist',
          details: { type: 'route', id: `${method} ${path}` },
        },
      });
    }
    if (status > 400 && status < 500) {
      return new ApiException({
        success: false,
        statusCode: status,
        error: { code: ErrorCode.RequestRefused, message, details: null },
      });
    }

    this.log.error(error);
    return new ApiException({
      success: false,
      statusCode: 500,
      error: {
        code: ErrorCode.InternalError,
        message: 'Something went wrong',
        details: null,
      },
    });
  }

  /** Reads Nest's errors and those of the body parser. */
  private describe(error: unknown): { status: number; message: string } {
    if (error instanceof HttpException) {
      return { status: error.getStatus(), message: error.message };
    }
    if (this.isHttpError(error)) {
      return { status: error.statusCode, message: error.message };
    }
    return { status: 500, message: '' };
  }
}
