import { Module } from '@nestjs/common';
import {
  BOOKING_EVENTS_TOPIC,
  EVENTS_TOPIC,
} from './constants/events.constants';
import { EventConsumerService } from './services/event-consumer.service';
import { EventProducerService } from './services/event-producer.service';

/** Owns the connection to Kafka: publishing and consuming events. */
@Module({
  providers: [
    { provide: EVENTS_TOPIC, useValue: BOOKING_EVENTS_TOPIC },
    EventProducerService,
    EventConsumerService,
  ],
  exports: [EventProducerService, EventConsumerService],
})
export class EventsModule {}
