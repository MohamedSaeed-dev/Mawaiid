import { z } from 'zod';
import { PAYMENT_STATUSES } from '../constants/payment-status.constants';
import { ErrorCode } from '../enums/error-code.enum';

const errorBody = <Code extends ErrorCode, Details extends z.ZodType>(
  code: Code,
  details: Details,
) => z.strictObject({ code: z.literal(code), message: z.string(), details });

const envelope = <
  Status extends number,
  Code extends ErrorCode,
  Details extends z.ZodType,
>(
  statusCode: Status,
  code: Code,
  details: Details,
) =>
  z.strictObject({
    success: z.literal(false),
    statusCode: z.literal(statusCode),
    error: errorBody(code, details),
  });

/** 400: every problem that was found. The field is null for the whole body. */
export const badRequestSchema = envelope(
  400,
  ErrorCode.InvalidRequest,
  z.strictObject({
    fields: z.array(
      z.strictObject({ field: z.string().nullable(), message: z.string() }),
    ),
  }),
);

/** 401: who the client is, is not known. One structure per code. */
export const unauthorizedSchema = z.strictObject({
  success: z.literal(false),
  statusCode: z.literal(401),
  error: z.discriminatedUnion('code', [
    errorBody(ErrorCode.SignInRequired, z.null()),
    errorBody(ErrorCode.SignInFailed, z.null()),
  ]),
});

/** 403: the signed-in user may not do this. */
export const forbiddenSchema = envelope(403, ErrorCode.NotAllowed, z.null());

/** 404: what was not found. */
export const notFoundSchema = envelope(
  404,
  ErrorCode.NotFound,
  z.strictObject({
    type: z.enum(['resource', 'booking', 'route']),
    id: z.string(),
  }),
);

/** 409: what stands in the way of the request. One structure per code. */
export const conflictSchema = z.strictObject({
  success: z.literal(false),
  statusCode: z.literal(409),
  error: z.discriminatedUnion('code', [
    errorBody(
      ErrorCode.TimeTaken,
      z.strictObject({
        resourceId: z.string(),
        startsAt: z.iso.datetime(),
        endsAt: z.iso.datetime(),
      }),
    ),
    errorBody(
      ErrorCode.HoldExpired,
      z.strictObject({ bookingId: z.string(), expiresAt: z.iso.datetime() }),
    ),
    errorBody(
      ErrorCode.BookingCancelled,
      z.strictObject({ bookingId: z.string() }),
    ),
    errorBody(
      ErrorCode.BookingStarted,
      z.strictObject({ bookingId: z.string(), startsAt: z.iso.datetime() }),
    ),
    errorBody(
      ErrorCode.PaymentNotCompleted,
      z.strictObject({
        bookingId: z.string(),
        // Null when no payment was started.
        paymentStatus: z.enum(PAYMENT_STATUSES).nullable(),
      }),
    ),
    errorBody(ErrorCode.EmailTaken, z.strictObject({ email: z.string() })),
  ]),
});

export type ConflictDto = z.output<typeof conflictSchema>;

/** 422: the key that belongs to another request. */
export const unprocessableSchema = envelope(
  422,
  ErrorCode.IdempotencyKeyReused,
  z.strictObject({ idempotencyKey: z.string() }),
);

/** 500: nothing about the cause, which is only logged. */
export const internalErrorSchema = envelope(
  500,
  ErrorCode.InternalError,
  z.null(),
);

/** 503: when to try again, as in the Retry-After header. */
export const unavailableSchema = envelope(
  503,
  ErrorCode.Busy,
  z.strictObject({ retryAfterSeconds: z.int().positive() }),
);

/** The body of every failed answer that the API defines. */
export const errorEnvelopeSchema = z.discriminatedUnion('statusCode', [
  badRequestSchema,
  unauthorizedSchema,
  forbiddenSchema,
  notFoundSchema,
  conflictSchema,
  unprocessableSchema,
  internalErrorSchema,
  unavailableSchema,
]);

export type ErrorEnvelopeDto = z.output<typeof errorEnvelopeSchema>;

/** Any other status that the HTTP layer answers by itself, such as 413. */
export const refusedSchema = z.strictObject({
  success: z.literal(false),
  statusCode: z.int(),
  error: z.strictObject({
    code: z.literal(ErrorCode.RequestRefused),
    message: z.string(),
    details: z.null(),
  }),
});

export type RefusedEnvelopeDto = z.output<typeof refusedSchema>;
