import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Secrets } from '../../../core/secrets/secrets';
import { RoundOutcome } from '../enums/round-outcome.enum';
import { failurePauseMs } from '../rules/delay-rules';
import { OutboxPublisherService } from './outbox-publisher.service';

/** Publishes what is waiting, and holds back while Kafka or the database fails. */
@Injectable()
export class OutboxDispatcherService implements OnModuleDestroy {
  private readonly log = new Logger(OutboxDispatcherService.name);
  private readonly stop = new AbortController();
  private failures = 0;
  private pausedUntil = 0;

  constructor(
    private readonly secrets: Secrets,
    private readonly publisher: OutboxPublisherService,
  ) {}

  /**
   * Call it regularly, and never twice at the same time. It does nothing while
   * it pauses after a failure, or when publishing is turned off.
   */
  async publishWaitingEvents(): Promise<void> {
    if (!this.secrets.outboxPublisher || Date.now() < this.pausedUntil) return;

    let outcome: RoundOutcome;
    try {
      do {
        outcome = await this.publisher.publishRound(this.stop.signal);
      } while (outcome === RoundOutcome.Full && !this.stop.signal.aborted);
    } catch (error) {
      this.pause();
      throw error;
    }

    if (outcome === RoundOutcome.KafkaUnavailable) {
      const seconds = this.pause() / 1000;
      this.log.warn(`Kafka is not available. Trying again in ${seconds} s`);
      return;
    }
    if (this.failures > 0) this.log.log('Publishing events works again');
    this.failures = 0;
  }

  /**
   * The first phase of a shutdown. The scheduler waits for the current run in
   * the next one, so without this a long backlog would delay the shutdown.
   */
  onModuleDestroy(): void {
    this.stop.abort();
  }

  /** Makes each pause longer than the one before, and returns its length. */
  private pause(): number {
    const pause = failurePauseMs(++this.failures);
    this.pausedUntil = Date.now() + pause;
    return pause;
  }
}
