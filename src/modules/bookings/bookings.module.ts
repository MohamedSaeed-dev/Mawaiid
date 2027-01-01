import { Module, type OnModuleInit } from '@nestjs/common';
import { SchemaCheckService } from '../../core/database/services/schema-check.service';
import { OutboxModule } from '../outbox/outbox.module';
import { PaymentsModule } from '../payments/payments.module';
import { REQUIRED_CONSTRAINTS } from './constants/booking.constants';
import { AvailabilityController } from './controllers/availability.controller';
import { BookingsController } from './controllers/bookings.controller';
import { BookingEventsService } from './services/booking-events.service';
import { BookingLifecycleService } from './services/booking-lifecycle.service';
import { BookingReadsService } from './services/booking-reads.service';
import { BookingsService } from './services/bookings.service';
import { ResourceTransactionService } from './services/resource-transaction.service';

/** Owns bookings and the rules that prevent overlaps. */
@Module({
  imports: [OutboxModule, PaymentsModule],
  controllers: [BookingsController, AvailabilityController],
  providers: [
    BookingsService,
    BookingLifecycleService,
    BookingReadsService,
    BookingEventsService,
    ResourceTransactionService,
  ],
  exports: [BookingsService],
})
export class BookingsModule implements OnModuleInit {
  constructor(private readonly schemaCheck: SchemaCheckService) {}

  /** Stops the application from starting without its constraints. */
  async onModuleInit(): Promise<void> {
    await this.schemaCheck.assertConstraintsExist(REQUIRED_CONSTRAINTS);
  }
}
