import {
  Module,
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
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
  // Every request and response is checked against the Zod schema of its DTO.
  providers: [
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({
        validateCustomDecorators: true,
      }),
    },
    { provide: APP_INTERCEPTOR, useClass: StandardSchemaSerializerInterceptor },
  ],
})
export class AppModule {}
