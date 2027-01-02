import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from '../../core/auth/auth.module';
import { BookingsModule } from '../bookings/bookings.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ScheduledJobsService } from './services/scheduled-jobs.service';

/**
 * Owns the scheduler, and decides when every recurring job runs. The other
 * modules do the work and know nothing about schedules.
 */
@Module({
  imports: [ScheduleModule.forRoot(), AuthModule, BookingsModule, OutboxModule],
  providers: [ScheduledJobsService],
})
export class ScheduledJobsModule {}
