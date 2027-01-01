import { Module } from '@nestjs/common';
import { BookingsModule } from './bookings/bookings.module';
import { EventsModule } from './events/events.module';
import { OutboxModule } from './outbox/outbox.module';
import { PaymentsModule } from './payments/payments.module';
import { ResourcesModule } from './resources/resources.module';

@Module({
  imports: [
    ResourcesModule,
    BookingsModule,
    PaymentsModule,
    OutboxModule,
    EventsModule,
  ],
})
export class AppModule {}
