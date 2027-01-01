import { Module } from '@nestjs/common';
import { PrismaModule } from './core/database/prisma.module';
import { SecretsModule } from './core/secrets/secrets.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { EventsModule } from './modules/events/events.module';
import { OutboxModule } from './modules/outbox/outbox.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ResourcesModule } from './modules/resources/resources.module';

@Module({
  imports: [
    SecretsModule,
    PrismaModule,
    ResourcesModule,
    BookingsModule,
    PaymentsModule,
    OutboxModule,
    EventsModule,
  ],
})
export class AppModule {}
