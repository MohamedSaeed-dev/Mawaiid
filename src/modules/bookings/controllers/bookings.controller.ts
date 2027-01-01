import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  SerializeOptions,
  UseFilters,
} from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { RequestHeaders } from '../../../common/decorators/request-headers.decorator';
import {
  bookingHeadersSchema,
  type BookingHeadersDto,
} from '../dtos/booking-headers.dto';
import {
  bookingHistoryResponseSchema,
  type BookingHistoryResponseDto,
} from '../dtos/booking-history-response.dto';
import {
  bookingResponseSchema,
  type BookingResponseDto,
} from '../dtos/booking-response.dto';
import {
  createBookingSchema,
  type CreateBookingDto,
} from '../dtos/create-booking.dto';
import { idParamsSchema, type IdParamsDto } from '../dtos/id-params.dto';
import {
  paymentResponseSchema,
  type PaymentResponseDto,
} from '../dtos/payment-response.dto';
import { BookingErrorFilter } from '../filters/booking-error.filter';
import { BookingLifecycleService } from '../services/booking-lifecycle.service';
import { BookingReadsService } from '../services/booking-reads.service';
import { BookingsService } from '../services/bookings.service';

@Controller('bookings')
@UseFilters(BookingErrorFilter)
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly lifecycle: BookingLifecycleService,
    private readonly reads: BookingReadsService,
  ) {}

  /** Answers 201 for a new booking, and 200 for a repeated request. */
  @Post()
  @SerializeOptions({ schema: bookingResponseSchema })
  async create(
    @Body({ schema: createBookingSchema }) body: CreateBookingDto,
    @RequestHeaders({ schema: bookingHeadersSchema })
    headers: BookingHeadersDto,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<BookingResponseDto> {
    const { booking, created } = await this.bookings.create({
      ...body,
      idempotencyKey: headers['idempotency-key'],
    });
    if (!created) response.status(HttpStatus.OK);
    return booking;
  }

  @Get(':id')
  @SerializeOptions({ schema: bookingResponseSchema })
  async read(
    @Param({ schema: idParamsSchema }) { id }: IdParamsDto,
  ): Promise<BookingResponseDto> {
    return this.reads.find(id);
  }

  @Get(':id/history')
  @SerializeOptions({ schema: bookingHistoryResponseSchema })
  async readHistory(
    @Param({ schema: idParamsSchema }) { id }: IdParamsDto,
  ): Promise<BookingHistoryResponseDto> {
    return { bookingId: id, events: await this.reads.findHistory(id) };
  }

  /** Answers 201 for a new payment, and 200 for one that is already open. */
  @Post(':id/payments')
  @SerializeOptions({ schema: paymentResponseSchema })
  async startPayment(
    @Param({ schema: idParamsSchema }) { id }: IdParamsDto,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<PaymentResponseDto> {
    const { payment, created } = await this.lifecycle.startPayment(id);
    if (!created) response.status(HttpStatus.OK);
    return payment;
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @SerializeOptions({ schema: bookingResponseSchema })
  async confirm(
    @Param({ schema: idParamsSchema }) { id }: IdParamsDto,
  ): Promise<BookingResponseDto> {
    return this.lifecycle.confirm(id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @SerializeOptions({ schema: bookingResponseSchema })
  async cancel(
    @Param({ schema: idParamsSchema }) { id }: IdParamsDto,
  ): Promise<BookingResponseDto> {
    return this.lifecycle.cancel(id);
  }
}
