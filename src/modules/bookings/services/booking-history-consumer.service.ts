import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Secrets } from '../../../core/secrets/secrets';
import { EventConsumerService } from '../../events/services/event-consumer.service';
import { BOOKING_HISTORY_GROUP } from '../constants/booking.constants';
import { BookingHistoryService } from './booking-history.service';

/** Fills the booking history from the events in Kafka. */
@Injectable()
export class BookingHistoryConsumerService implements OnApplicationBootstrap {
  constructor(
    private readonly secrets: Secrets,
    private readonly events: EventConsumerService,
    private readonly history: BookingHistoryService,
    @Inject(BOOKING_HISTORY_GROUP) private readonly groupId: string,
  ) {}

  /** Runs after the schema check, so the database is known to be usable. */
  onApplicationBootstrap(): void {
    if (!this.secrets.bookingHistoryConsumer) return;
    this.events.consume(this.groupId, (event) => this.history.record(event));
  }
}
