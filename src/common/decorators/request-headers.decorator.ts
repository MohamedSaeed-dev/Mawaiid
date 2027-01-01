import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';

/** The request headers. Unlike Nest's @Headers(), it accepts a schema. */
export const RequestHeaders = createParamDecorator(
  (_data: undefined, context: ExecutionContext) =>
    context.switchToHttp().getRequest<NodeRequest>().headers,
);
