import { Module, type OnModuleInit } from '@nestjs/common';
import { SchemaCheckService } from '../../core/database/services/schema-check.service';
import { OutboxModule } from '../outbox/outbox.module';
import { REQUIRED_CONSTRAINTS } from './constants/booking.constants';
import { BookingsController } from './controllers/bookings.controller';
import { BookingsService } from './services/bookings.service';
import { ResourceTransactionService } from './services/resource-transaction.service';

/** Owns bookings and the rules that prevent overlaps. */
@Module({
  imports: [OutboxModule],
  controllers: [BookingsController],
  providers: [BookingsService, ResourceTransactionService],
  exports: [BookingsService],
})
export class BookingsModule implements OnModuleInit {
  constructor(private readonly schemaCheck: SchemaCheckService) {}

  /** Stops the application from starting without its constraints. */
  async onModuleInit(): Promise<void> {
    await this.schemaCheck.assertConstraintsExist(REQUIRED_CONSTRAINTS);
  }
}
