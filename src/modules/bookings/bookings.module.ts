import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module';
import { BookingsService } from './services/bookings.service';

/** Owns bookings and the rules that prevent overlaps. */
@Module({
  imports: [OutboxModule],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
