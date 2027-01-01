import { Injectable, StandardSchemaValidationPipe } from '@nestjs/common';
import { ErrorCode } from '../enums/error-code.enum';
import { ApiException } from '../errors/api.exception';

/** Checks parameters that have a schema, and names every invalid field. */
@Injectable()
export class SchemaValidationPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({
      validateCustomDecorators: true,
      exceptionFactory: (issues) =>
        new ApiException({
          success: false,
          statusCode: 400,
          error: {
            code: ErrorCode.InvalidRequest,
            message: 'The request is invalid',
            details: {
              fields: issues.map(({ path, message }) => ({
                field: path?.length
                  ? path
                      .map((part) =>
                        String(typeof part === 'object' ? part.key : part),
                      )
                      .join('.')
                  : null,
                message,
              })),
            },
          },
        }),
    });
  }
}
