import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module';
import { BookingsController } from './controllers/bookings.controller';
import { BookingsService } from './services/bookings.service';

/** Owns bookings and the rules that prevent overlaps. */
@Module({
  imports: [OutboxModule],
  controllers: [BookingsController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
