import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from './app.module';
import { BookingsModule } from './bookings/bookings.module';
import { EventsModule } from './events/events.module';
import { OutboxModule } from './outbox/outbox.module';
import { PaymentsModule } from './payments/payments.module';
import { ResourcesModule } from './resources/resources.module';

describe('AppModule', () => {
  let moduleRef: TestingModule;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it.each([
    ResourcesModule,
    BookingsModule,
    PaymentsModule,
    OutboxModule,
    EventsModule,
  ])('wires %p', (module) => {
    expect(moduleRef.get(module)).toBeInstanceOf(module);
  });
});
