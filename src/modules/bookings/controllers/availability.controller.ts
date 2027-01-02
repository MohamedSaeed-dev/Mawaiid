import { Public } from '@nestjs/authentication';
import {
  Controller,
  Get,
  Param,
  Query,
  SerializeOptions,
  UseFilters,
} from '@nestjs/common';
import {
  availabilityQuerySchema,
  type AvailabilityQueryDto,
} from '../dtos/availability-query.dto';
import {
  availabilityResponseSchema,
  type AvailabilityResponseDto,
} from '../dtos/availability-response.dto';
import { idParamsSchema, type IdParamsDto } from '../dtos/id-params.dto';
import { BookingErrorFilter } from '../filters/booking-error.filter';
import { BookingReadsService } from '../services/booking-reads.service';

/** Here and not in the resources module, which knows nothing about bookings. */
@Controller('resources/:id/availability')
@UseFilters(BookingErrorFilter)
export class AvailabilityController {
  constructor(private readonly reads: BookingReadsService) {}

  /** Open to everyone, because it never shows who booked. */
  @Get()
  @Public()
  @SerializeOptions({ schema: availabilityResponseSchema })
  async read(
    @Param({ schema: idParamsSchema }) { id }: IdParamsDto,
    @Query({ schema: availabilityQuerySchema })
    { from, to }: AvailabilityQueryDto,
  ): Promise<AvailabilityResponseDto> {
    const busy = await this.reads.findBusyTimes(id, from, to);
    return { resourceId: id, from, to, busy };
  }
}
