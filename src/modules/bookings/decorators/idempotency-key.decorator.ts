import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';

/** Reads the Idempotency-Key header, which @Headers() cannot validate. */
export const IdempotencyKey = createParamDecorator(
  (_data: undefined, context: ExecutionContext) =>
    context.switchToHttp().getRequest<NodeRequest>().headers['idempotency-key'],
);
