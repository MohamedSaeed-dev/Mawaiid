import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { AuthModule } from '../core/auth/auth.module';
import { PrismaService } from '../core/database/services/prisma.service';
import { Secrets } from '../core/secrets/secrets';
import { BookingsModule } from '../modules/bookings/bookings.module';
import { EventsModule } from '../modules/events/events.module';
import { OutboxModule } from '../modules/outbox/outbox.module';
import { PaymentsModule } from '../modules/payments/payments.module';
import { ResourcesModule } from '../modules/resources/resources.module';
import { ScheduledJobsModule } from '../modules/scheduled-jobs/scheduled-jobs.module';
import { UsersModule } from '../modules/users/users.module';

describe('AppModule', () => {
  let moduleRef: TestingModule;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Compiling opens no connection, so this address is never used.
      .overrideProvider(Secrets)
      .useValue(
        new Secrets(3000, 'postgresql://unused.test/db', 15, 'mock', [
          '127.0.0.1:1',
        ]),
      )
      .compile();
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it.each([
    AuthModule,
    UsersModule,
    ResourcesModule,
    BookingsModule,
    PaymentsModule,
    OutboxModule,
    EventsModule,
    ScheduledJobsModule,
    PrismaService,
  ])('wires %p', (module) => {
    expect(moduleRef.get(module)).toBeInstanceOf(module);
  });
});
