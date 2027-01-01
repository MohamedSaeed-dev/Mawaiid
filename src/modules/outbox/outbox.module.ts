import { Module } from '@nestjs/common';
import { OutboxService } from './services/outbox.service';

/** Owns the outbox_event table that records events to publish. */
@Module({
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}
