import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Secrets } from '../../../core/secrets/secrets';
import type { EventMessageDto } from '../dtos/event-message.dto';
import {
  EventRefusedError,
  KafkaUnavailableError,
} from '../errors/events.errors';
import { EventProducerService } from '../services/event-producer.service';

const { ErrorCodes, KafkaJSError } = KafkaJS;

const event: EventMessageDto = {
  eventId: '0197a000-0000-7000-8000-00000000000a',
  eventType: 'booking.created',
  sequence: '1',
  resourceId: '0197a000-0000-7000-8000-00000000000b',
  recordedAt: '2027-01-01T10:00:00.000Z',
  payload: { status: 'PENDING', expiresAt: null },
};

// How it handles connections and errors. Sending is tested against a real
// Kafka in test/integration.
describe('EventProducerService', () => {
  const admin = {
    connect: jest.fn(),
    createTopics: jest.fn(),
    disconnect: jest.fn(),
  };
  const producer = {
    connect: jest.fn(),
    send: jest.fn(),
    disconnect: jest.fn(),
  };
  let events: EventProducerService;

  beforeEach(() => {
    jest.resetAllMocks();
    producer.send.mockResolvedValue([{ baseOffset: '0' }]);
    jest
      .spyOn(KafkaJS.Kafka.prototype, 'admin')
      .mockReturnValue(admin as unknown as KafkaJS.Admin);
    jest
      .spyOn(KafkaJS.Kafka.prototype, 'producer')
      .mockReturnValue(producer as unknown as KafkaJS.Producer);
    events = new EventProducerService(
      new Secrets(3000, 'postgresql://unused.test/db', 15, 'mock', [
        '127.0.0.1:1',
      ]),
      'test-topic',
    );
  });

  const failWith = (code: number) =>
    producer.send.mockRejectedValueOnce(new KafkaJSError('test', { code }));

  it('does not connect before the first event', async () => {
    await events.onApplicationShutdown();
    expect(admin.connect).not.toHaveBeenCalled();
    expect(producer.connect).not.toHaveBeenCalled();
  });

  it('uses the resource as the key', async () => {
    await events.send(event);
    expect(producer.send).toHaveBeenCalledWith({
      topic: 'test-topic',
      messages: [{ key: event.resourceId, value: JSON.stringify(event) }],
    });
  });

  it('opens one connection for simultaneous events', async () => {
    await Promise.all([events.send(event), events.send(event)]);
    await events.send(event);
    expect(producer.connect).toHaveBeenCalledTimes(1);
    expect(producer.send).toHaveBeenCalledTimes(3);
  });

  it('connects again after a connection that failed', async () => {
    producer.connect.mockRejectedValueOnce(new Error('unreachable'));
    await expect(events.send(event)).rejects.toThrow(KafkaUnavailableError);
    await expect(events.send(event)).resolves.toBeUndefined();
    expect(producer.connect).toHaveBeenCalledTimes(2);
  });

  it('closes the admin connection when creating the topic fails', async () => {
    admin.createTopics.mockRejectedValueOnce(new Error('timed out'));
    await expect(events.send(event)).rejects.toThrow(KafkaUnavailableError);
    expect(admin.disconnect).toHaveBeenCalledTimes(1);
  });

  it('keeps the connection when Kafka refuses one event', async () => {
    failWith(ErrorCodes.ERR_MSG_SIZE_TOO_LARGE);
    await expect(events.send(event)).rejects.toThrow(EventRefusedError);
    await events.send(event);
    expect(producer.connect).toHaveBeenCalledTimes(1);
  });

  it('keeps the connection when Kafka does not answer in time', async () => {
    failWith(ErrorCodes.ERR__MSG_TIMED_OUT);
    await expect(events.send(event)).rejects.toThrow(KafkaUnavailableError);
    await events.send(event);
    expect(producer.connect).toHaveBeenCalledTimes(1);
  });

  it.each([[[]], [[{ baseOffset: '-1001' }]], [[{}]]])(
    'does not trust a confirmation without an offset: %j',
    async (result) => {
      producer.send.mockResolvedValueOnce(result);
      await expect(events.send(event)).rejects.toThrow(KafkaUnavailableError);
      await expect(events.send(event)).resolves.toBeUndefined();
    },
  );

  it('sends one request at a time', async () => {
    await events.send(event);
    expect(KafkaJS.Kafka.prototype.producer).toHaveBeenCalledWith(
      expect.objectContaining({ 'max.in.flight': 1 }),
    );
  });

  it('replaces a producer that can no longer send', async () => {
    failWith(ErrorCodes.ERR__FATAL);
    await expect(events.send(event)).rejects.toThrow(KafkaUnavailableError);
    expect(producer.disconnect).toHaveBeenCalledTimes(1);
    await events.send(event);
    expect(producer.connect).toHaveBeenCalledTimes(2);
  });

  it('closes the connection when the application stops', async () => {
    await events.send(event);
    await events.onApplicationShutdown();
    expect(producer.disconnect).toHaveBeenCalledTimes(1);
  });
});
