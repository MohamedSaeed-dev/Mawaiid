import { setTimeout as wait } from 'node:timers/promises';
import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Logger } from '@nestjs/common';
import { Secrets } from '../../../core/secrets/secrets';
import type { EventMessageDto } from '../dtos/event-message.dto';
import { UnreadableEventError } from '../errors/events.errors';
import { EventConsumerService } from '../services/event-consumer.service';

jest.mock('node:timers/promises', () => ({ setTimeout: jest.fn() }));

const event: EventMessageDto = {
  eventId: '0197a000-0000-7000-8000-00000000000a',
  eventType: 'booking.created',
  sequence: '1',
  resourceId: '0197a000-0000-7000-8000-00000000000b',
  recordedAt: '2027-01-01T10:00:00.000Z',
  payload: { status: 'PENDING', expiresAt: null },
};

// How it reacts to errors and to the shutdown. Reading is tested against a real
// Kafka in test/integration.
describe('EventConsumerService', () => {
  const admin = {
    connect: jest.fn(),
    createTopics: jest.fn(),
    disconnect: jest.fn(),
  };
  const consumer = {
    connect: jest.fn(),
    subscribe: jest.fn(),
    run: jest.fn(),
    disconnect: jest.fn(),
  };
  const delay = jest.mocked(wait);
  const handle = jest.fn();
  let createConsumer: jest.SpyInstance;
  let logError: jest.SpyInstance;
  let events: EventConsumerService;

  beforeEach(() => {
    jest.resetAllMocks();
    jest
      .spyOn(KafkaJS.Kafka.prototype, 'admin')
      .mockReturnValue(admin as unknown as KafkaJS.Admin);
    createConsumer = jest
      .spyOn(KafkaJS.Kafka.prototype, 'consumer')
      .mockReturnValue(consumer as unknown as KafkaJS.Consumer);
    jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    logError = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    events = new EventConsumerService(
      new Secrets(3000, 'postgresql://unused.test/db', 15, 'mock', [
        '127.0.0.1:1',
      ]),
      'test-topic',
    );
  });

  afterEach(async () => {
    await events.beforeApplicationShutdown();
  });

  /** Starts it, and returns the function that Kafka calls with each message. */
  const start = async (): Promise<(value: string) => Promise<void>> => {
    const reader = new Promise<KafkaJS.EachMessageHandler>((resolve) => {
      consumer.run.mockImplementation(
        ({ eachMessage }: { eachMessage: KafkaJS.EachMessageHandler }) =>
          resolve(eachMessage),
      );
    });
    events.consume('test-group', handle);
    const eachMessage = await reader;
    return (value) =>
      eachMessage({
        topic: 'test-topic',
        partition: 0,
        message: { offset: '7', value: Buffer.from(value) },
      } as KafkaJS.EachMessagePayload);
  };

  it('opens no connection until something consumes', async () => {
    await events.beforeApplicationShutdown();
    expect(createConsumer).not.toHaveBeenCalled();
    expect(admin.connect).not.toHaveBeenCalled();
  });

  it('creates the topic before it subscribes', async () => {
    await start();
    expect(admin.createTopics.mock.invocationCallOrder[0]).toBeLessThan(
      consumer.subscribe.mock.invocationCallOrder[0]!,
    );
    expect(consumer.subscribe).toHaveBeenCalledWith({ topic: 'test-topic' });
  });

  it('gives the event to the handler', async () => {
    const receive = await start();
    await receive(JSON.stringify(event));
    expect(handle).toHaveBeenCalledWith(event);
    expect(delay).not.toHaveBeenCalled();
  });

  it('connects with a new consumer after each failure, waiting longer', async () => {
    consumer.connect
      .mockRejectedValueOnce(new Error('unreachable'))
      .mockRejectedValueOnce(new Error('unreachable'));
    await start();
    expect(createConsumer).toHaveBeenCalledTimes(3);
    expect(consumer.disconnect).toHaveBeenCalledTimes(2);
    expect(delay.mock.calls.map(([ms]) => ms)).toEqual([1_000, 2_000]);
  });

  it('skips a message it cannot parse', async () => {
    const receive = await start();
    await expect(receive('not JSON')).resolves.toBeUndefined();
    expect(handle).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('test-topic, partition 0, offset 7'),
    );
  });

  it('skips an event that the handler calls unreadable', async () => {
    handle.mockRejectedValueOnce(new UnreadableEventError('test'));
    const receive = await start();
    await expect(receive(JSON.stringify(event))).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalledTimes(1);
    expect(delay).not.toHaveBeenCalled();
  });

  it('waits and passes on any other error, so that Kafka sends the event again', async () => {
    const failure = new Error('database down');
    handle
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(failure);
    const receive = await start();
    const value = JSON.stringify(event);
    await expect(receive(value)).rejects.toBe(failure);
    await expect(receive(value)).rejects.toBe(failure);
    await receive(value);
    await expect(receive(value)).rejects.toBe(failure);
    // A success starts the waits again from the shortest.
    expect(delay.mock.calls.map(([ms]) => ms)).toEqual([1_000, 2_000, 1_000]);
  });

  it('disconnects when the application stops', async () => {
    await start();
    expect(consumer.disconnect).not.toHaveBeenCalled();
    await events.beforeApplicationShutdown();
    expect(consumer.disconnect).toHaveBeenCalledTimes(1);
    expect(createConsumer).toHaveBeenCalledTimes(1);
  });
});
