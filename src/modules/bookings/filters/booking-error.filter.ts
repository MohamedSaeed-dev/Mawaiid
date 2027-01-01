import { type ArgumentsHost, Catch } from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import type { ConflictDto } from '../../../common/dtos/error-envelope.dto';
import { ErrorCode } from '../../../common/enums/error-code.enum';
import { ApiException } from '../../../common/errors/api.exception';
import { ErrorEnvelopeFilter } from '../../../common/filters/error-envelope.filter';
import { RETRY_AFTER_SECONDS } from '../constants/booking.constants';
import {
  BookingBusyError,
  BookingCancelledError,
  BookingError,
  BookingNotFoundError,
  BookingStartedError,
  HoldExpiredError,
  IdempotencyKeyReusedError,
  InvalidBookingTimesError,
  PaymentNotCompletedError,
  PaymentUnavailableError,
  ResourceNotFoundError,
  TimeTakenError,
} from '../errors/booking.errors';

/** Turns the errors of the booking logic into HTTP answers. */
@Catch(BookingError)
export class BookingErrorFilter extends ErrorEnvelopeFilter {
  override catch(error: BookingError, host: ArgumentsHost): void {
    if (this.canRetry(error)) {
      host
        .switchToHttp()
        .getResponse<NodeResponse>()
        .setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
    }
    super.catch(this.translate(error), host);
  }

  private translate(error: BookingError): Error {
    const { message } = error;
    if (error instanceof InvalidBookingTimesError) {
      return new ApiException({
        success: false,
        statusCode: 400,
        error: {
          code: ErrorCode.InvalidRequest,
          message: 'The request is invalid',
          details: { fields: [{ field: error.field, message }] },
        },
      });
    }
    if (error instanceof ResourceNotFoundError) {
      return this.notFound(message, 'resource', error.resourceId);
    }
    if (error instanceof BookingNotFoundError) {
      return this.notFound(message, 'booking', error.bookingId);
    }
    if (error instanceof TimeTakenError) {
      const { resourceId, startsAt, endsAt } = error.request;
      return this.conflict({
        code: ErrorCode.TimeTaken,
        message,
        details: {
          resourceId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
        },
      });
    }
    if (error instanceof HoldExpiredError) {
      const { id, expiresAt } = error.booking;
      return this.conflict({
        code: ErrorCode.HoldExpired,
        message,
        // Only a booking that had an expiry time can expire.
        details: { bookingId: id, expiresAt: expiresAt!.toISOString() },
      });
    }
    if (error instanceof BookingCancelledError) {
      return this.conflict({
        code: ErrorCode.BookingCancelled,
        message,
        details: { bookingId: error.bookingId },
      });
    }
    if (error instanceof BookingStartedError) {
      const { id, startsAt } = error.booking;
      return this.conflict({
        code: ErrorCode.BookingStarted,
        message,
        details: { bookingId: id, startsAt: startsAt.toISOString() },
      });
    }
    if (error instanceof PaymentNotCompletedError) {
      const { bookingId, paymentStatus } = error;
      return this.conflict({
        code: ErrorCode.PaymentNotCompleted,
        message,
        details: { bookingId, paymentStatus },
      });
    }
    if (error instanceof IdempotencyKeyReusedError) {
      return new ApiException({
        success: false,
        statusCode: 422,
        error: {
          code: ErrorCode.IdempotencyKeyReused,
          message,
          details: { idempotencyKey: error.idempotencyKey },
        },
      });
    }
    if (this.canRetry(error)) {
      return new ApiException({
        success: false,
        statusCode: 503,
        error: {
          code: ErrorCode.Busy,
          message,
          details: { retryAfterSeconds: RETRY_AFTER_SECONDS },
        },
      });
    }
    return error;
  }

  private canRetry(error: BookingError): boolean {
    return (
      error instanceof BookingBusyError ||
      error instanceof PaymentUnavailableError
    );
  }

  private notFound(
    message: string,
    type: 'resource' | 'booking',
    id: string,
  ): ApiException {
    return new ApiException({
      success: false,
      statusCode: 404,
      error: { code: ErrorCode.NotFound, message, details: { type, id } },
    });
  }

  private conflict(error: ConflictDto['error']): ApiException {
    return new ApiException({ success: false, statusCode: 409, error });
  }
}
