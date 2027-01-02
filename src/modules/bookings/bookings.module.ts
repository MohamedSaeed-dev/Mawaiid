import { Module, type OnModuleInit } from '@nestjs/common';
import { SchemaCheckService } from '../../core/database/services/schema-check.service';
import { EventsModule } from '../events/events.module';
import { OutboxModule } from '../outbox/outbox.module';
import { PaymentsModule } from '../payments/payments.module';
import {
  BOOKING_HISTORY_GROUP,
  BOOKING_HISTORY_GROUP_ID,
  REQUIRED_CONSTRAINTS,
} from './constants/booking.constants';
import { AvailabilityController } from './controllers/availability.controller';
import { BookingsController } from './controllers/bookings.controller';
import { BookingEventsService } from './services/booking-events.service';
import { BookingHistoryConsumerService } from './services/booking-history-consumer.service';
import { BookingHistoryService } from './services/booking-history.service';
import { BookingLifecycleService } from './services/booking-lifecycle.service';
import { BookingReadsService } from './services/booking-reads.service';
import { BookingsService } from './services/bookings.service';
import { HoldExpiryService } from './services/hold-expiry.service';
import { PaymentReconciliationService } from './services/payment-reconciliation.service';
import { ResourceTransactionService } from './services/resource-transaction.service';

/** Owns bookings and the rules that prevent overlaps. */
@Module({
  imports: [EventsModule, OutboxModule, PaymentsModule],
  controllers: [BookingsController, AvailabilityController],
  providers: [
    BookingsService,
    BookingLifecycleService,
    BookingReadsService,
    BookingEventsService,
    HoldExpiryService,
    PaymentReconciliationService,
    ResourceTransactionService,
    { provide: BOOKING_HISTORY_GROUP, useValue: BOOKING_HISTORY_GROUP_ID },
    BookingHistoryService,
    BookingHistoryConsumerService,
  ],
  exports: [BookingsService, HoldExpiryService, PaymentReconciliationService],
})
export class BookingsModule implements OnModuleInit {
  constructor(private readonly schemaCheck: SchemaCheckService) {}

  /** Stops the application from starting without its constraints. */
  async onModuleInit(): Promise<void> {
    await this.schemaCheck.assertConstraintsExist(REQUIRED_CONSTRAINTS);
  }
}
