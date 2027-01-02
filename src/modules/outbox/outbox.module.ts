import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { OutboxCleanupService } from './services/outbox-cleanup.service';
import { OutboxDispatcherService } from './services/outbox-dispatcher.service';
import { OutboxPublisherService } from './services/outbox-publisher.service';
import { OutboxService } from './services/outbox.service';

/** Owns the outbox_events table: records events, and sends them to Kafka. */
@Module({
  imports: [EventsModule],
  providers: [
    OutboxService,
    OutboxPublisherService,
    OutboxDispatcherService,
    OutboxCleanupService,
  ],
  exports: [OutboxService, OutboxDispatcherService, OutboxCleanupService],
})
export class OutboxModule {}
