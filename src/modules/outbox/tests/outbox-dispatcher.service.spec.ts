import { Logger } from '@nestjs/common';
import { Secrets } from '../../../core/secrets/secrets';
import { RoundOutcome } from '../enums/round-outcome.enum';
import { OutboxDispatcherService } from '../services/outbox-dispatcher.service';
import type { OutboxPublisherService } from '../services/outbox-publisher.service';

const { Done, Full, KafkaUnavailable } = RoundOutcome;

describe('OutboxDispatcherService', () => {
  const publishRound = jest.fn();
  let now: number;
  let dispatcher: OutboxDispatcherService;

  const createDispatcher = (enabled = true) =>
    new OutboxDispatcherService(
      new Secrets(
        3000,
        'postgresql://unused.test/db',
        15,
        'mock',
        [],
        false,
        enabled,
      ),
      { publishRound } as unknown as OutboxPublisherService,
    );

  beforeEach(() => {
    publishRound.mockReset().mockResolvedValue(Done);
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    dispatcher = createDispatcher();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Calls it every second, and returns the seconds in which it did work. */
  const workingSeconds = async (seconds: number): Promise<number[]> => {
    const working: number[] = [];
    for (let second = 0; second < seconds; second++) {
      const calls = publishRound.mock.calls.length;
      await dispatcher.publishWaitingEvents().catch(() => undefined);
      if (publishRound.mock.calls.length > calls) working.push(second);
      now += 1000;
    }
    return working;
  };

  it('continues at once after a full round', async () => {
    publishRound.mockResolvedValueOnce(Full).mockResolvedValueOnce(Full);
    await dispatcher.publishWaitingEvents();
    expect(publishRound).toHaveBeenCalledTimes(3);
  });

  it('pauses longer each time Kafka is not available', async () => {
    publishRound.mockResolvedValue(KafkaUnavailable);
    await expect(workingSeconds(20)).resolves.toEqual([0, 1, 3, 7, 15]);
  });

  it('starts with a short pause again after a success', async () => {
    for (const outcome of [KafkaUnavailable, KafkaUnavailable, Done]) {
      publishRound.mockResolvedValueOnce(outcome);
    }
    publishRound.mockResolvedValue(KafkaUnavailable);
    await expect(workingSeconds(8)).resolves.toEqual([0, 1, 3, 4, 5, 7]);
  });

  it('pauses after a database error too, and reports it', async () => {
    const error = new Error('connection lost');
    publishRound.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    await expect(dispatcher.publishWaitingEvents()).rejects.toBe(error);
    now += 1000;
    await expect(dispatcher.publishWaitingEvents()).rejects.toBe(error);
    now += 1000;
    await dispatcher.publishWaitingEvents();
    expect(publishRound).toHaveBeenCalledTimes(2);
  });

  it('starts no other round once the application stops', async () => {
    publishRound.mockImplementation(async () => {
      dispatcher.onModuleDestroy();
      return Full;
    });
    await dispatcher.publishWaitingEvents();
    expect(publishRound).toHaveBeenCalledTimes(1);
    expect(publishRound.mock.lastCall![0].aborted).toBe(true);
  });

  it('does nothing when it is turned off', async () => {
    await createDispatcher(false).publishWaitingEvents();
    expect(publishRound).not.toHaveBeenCalled();
  });
});
