import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  type HttpException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { NodeResponse } from '@nestjs/platform-node';
import { RETRY_AFTER_SECONDS } from '../constants/booking.constants';
import {
  BookingBusyError,
  BookingError,
  IdempotencyKeyReusedError,
  InvalidBookingTimesError,
  ResourceNotFoundError,
  TimeTakenError,
} from '../errors/booking.errors';

/** Turns the errors of the booking logic into HTTP answers. */
@Catch(BookingError)
export class BookingErrorFilter extends BaseExceptionFilter<BookingError> {
  override catch(error: BookingError, host: ArgumentsHost): void {
    if (error instanceof BookingBusyError) {
      host
        .switchToHttp()
        .getResponse<NodeResponse>()
        .setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
    }
    super.catch(this.toHttpException(error), host);
  }

  private toHttpException(error: BookingError): HttpException {
    const { message } = error;
    if (error instanceof InvalidBookingTimesError) {
      return new BadRequestException(message);
    }
    if (error instanceof ResourceNotFoundError) {
      return new NotFoundException(message);
    }
    if (error instanceof TimeTakenError) {
      return new ConflictException(message);
    }
    if (error instanceof IdempotencyKeyReusedError) {
      return new UnprocessableEntityException(message);
    }
    if (error instanceof BookingBusyError) {
      return new ServiceUnavailableException(message);
    }
    return new InternalServerErrorException();
  }
}
