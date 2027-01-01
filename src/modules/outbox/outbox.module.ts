import { Module } from '@nestjs/common';
import { OutboxCleanupService } from './services/outbox-cleanup.service';
import { OutboxService } from './services/outbox.service';

/** Owns the outbox_event table that records events to publish. */
@Module({
  providers: [OutboxService, OutboxCleanupService],
  exports: [OutboxService, OutboxCleanupService],
})
export class OutboxModule {}
