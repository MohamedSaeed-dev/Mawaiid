import {
  Body,
  Controller,
  HttpStatus,
  Post,
  Res,
  SerializeOptions,
  UseFilters,
} from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { IdempotencyKey } from '../decorators/idempotency-key.decorator';
import {
  bookingResponseSchema,
  type BookingResponseDto,
} from '../dtos/booking-response.dto';
import {
  createBookingSchema,
  type CreateBookingDto,
} from '../dtos/create-booking.dto';
import { idempotencyKeySchema } from '../dtos/idempotency-key.dto';
import { BookingErrorFilter } from '../filters/booking-error.filter';
import { BookingsService } from '../services/bookings.service';

@Controller('bookings')
@UseFilters(BookingErrorFilter)
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  /** Answers 201 for a new booking, and 200 for a repeated request. */
  @Post()
  @SerializeOptions({ schema: bookingResponseSchema })
  async create(
    @Body({ schema: createBookingSchema }) body: CreateBookingDto,
    @IdempotencyKey({ schema: idempotencyKeySchema }) idempotencyKey: string,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<BookingResponseDto> {
    const { booking, created } = await this.bookings.create({
      ...body,
      idempotencyKey,
    });
    if (!created) response.status(HttpStatus.OK);
    return booking;
  }
}
