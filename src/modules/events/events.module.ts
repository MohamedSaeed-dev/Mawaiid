import { Module } from '@nestjs/common';
import {
  BOOKING_EVENTS_TOPIC,
  EVENTS_TOPIC,
} from './constants/events.constants';
import { EventProducerService } from './services/event-producer.service';

/** Owns the connection to Kafka: publishing and consuming events. */
@Module({
  providers: [
    { provide: EVENTS_TOPIC, useValue: BOOKING_EVENTS_TOPIC },
    EventProducerService,
  ],
  exports: [EventProducerService],
})
export class EventsModule {}
