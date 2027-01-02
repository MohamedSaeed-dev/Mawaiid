import { Module, StandardSchemaSerializerInterceptor } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ErrorEnvelopeFilter } from './common/filters/error-envelope.filter';
import { SuccessEnvelopeInterceptor } from './common/interceptors/success-envelope.interceptor';
import { SchemaValidationPipe } from './common/pipes/schema-validation.pipe';
import { AuthModule } from './core/auth/auth.module';
import { PrismaModule } from './core/database/prisma.module';
import { SecretsModule } from './core/secrets/secrets.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { EventsModule } from './modules/events/events.module';
import { OutboxModule } from './modules/outbox/outbox.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ResourcesModule } from './modules/resources/resources.module';
import { ScheduledJobsModule } from './modules/scheduled-jobs/scheduled-jobs.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    SecretsModule,
    PrismaModule,
    AuthModule,
    UsersModule,
    ResourcesModule,
    BookingsModule,
    PaymentsModule,
    OutboxModule,
    EventsModule,
    ScheduledJobsModule,
  ],
  // Requests and responses are checked against the Zod schemas of their DTOs,
  // and every answer is put into the envelope.
  providers: [
    { provide: APP_PIPE, useClass: SchemaValidationPipe },
    { provide: APP_FILTER, useClass: ErrorEnvelopeFilter },
    // The first interceptor sees the response last, so this wraps checked data.
    { provide: APP_INTERCEPTOR, useClass: SuccessEnvelopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: StandardSchemaSerializerInterceptor },
  ],
})
export class AppModule {}
