import { HttpException } from '@nestjs/common';
import type {
  ErrorEnvelopeDto,
  RefusedEnvelopeDto,
} from '../dtos/error-envelope.dto';

/** An error answer whose body is already in the envelope. */
export class ApiException extends HttpException {
  constructor(readonly envelope: ErrorEnvelopeDto | RefusedEnvelopeDto) {
    super(envelope, envelope.statusCode);
  }
}
