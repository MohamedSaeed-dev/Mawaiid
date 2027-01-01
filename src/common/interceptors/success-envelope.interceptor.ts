import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { map, type Observable } from 'rxjs';
import type { SuccessEnvelope } from '../interfaces/success-envelope.interface';

/** Puts what a controller returns into the envelope. */
@Injectable()
export class SuccessEnvelopeInterceptor<Data> implements NestInterceptor<
  Data,
  SuccessEnvelope<Data>
> {
  intercept(
    context: ExecutionContext,
    next: CallHandler<Data>,
  ): Observable<SuccessEnvelope<Data>> {
    const response = context.switchToHttp().getResponse<NodeResponse>();
    return next.handle().pipe(
      map((data) => ({
        success: true,
        // Read here because a controller can change it while it runs.
        statusCode: response.statusCode,
        data,
      })),
    );
  }
}
