import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import {
  EventRefusedError,
  KafkaUnavailableError,
} from '../../events/errors/events.errors';
import type { EventProducerService } from '../../events/services/event-producer.service';
import { RoundOutcome } from '../enums/round-outcome.enum';
import { OutboxPublisherService } from '../services/outbox-publisher.service';
import type { OutboxEvent } from '../types/outbox-event.type';
import { outboxEvent } from './outbox-events';

const NOW = new Date('2027-01-01T12:00:00.000Z');

// How a round sends events and what it saves. Claiming them is tested against
// a real database in test/integration.
describe('OutboxPublisherService', () => {
  const send = jest.fn();
  const updates: { ids: unknown; values: object }[] = [];
  let waiting: OutboxEvent[];
  let publisher: OutboxPublisherService;

  /** Stands in for the queries of one round. */
  const createTransaction = () => {
    const answers = [
      [{ value: '' }],
      [...new Set(waiting.map((event) => event.resourceId))].map((id) => ({
        id,
      })),
      [{ now: NOW }],
    ];
    const sql = () => ({ returnsRow: () => ({ build: () => ({}) }) });
    const column = { in: (values: unknown) => values };
    const collection = (ids?: unknown) => ({
      where: (filter: unknown) =>
        collection(
          typeof filter === 'function'
            ? filter({ id: column, resourceId: column })
            : [(filter as { id?: string }).id],
        ),
      orderBy: () => collection(ids),
      limit: () => collection(ids),
      all: async () => waiting,
      updateAll: async (values: object) => {
        updates.push({ ids, values });
      },
    });
    return {
      raw: { sql },
      query: async () => answers.shift(),
      orm: { public: { OutboxEvent: collection() } },
    };
  };

  beforeEach(() => {
    send.mockReset().mockResolvedValue(undefined);
    updates.length = 0;
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const client = {
      transaction: (work: (tx: unknown) => unknown) =>
        work(createTransaction()),
    };
    publisher = new OutboxPublisherService(
      { client } as unknown as PrismaService,
      { send } as unknown as EventProducerService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const publishRound = (stop = new AbortController().signal) =>
    publisher.publishRound(stop);
  const sentSequences = () => send.mock.calls.map(([event]) => event.sequence);
  const published = (...events: OutboxEvent[]) => ({
    ids: events.map(({ id }) => id),
    values: { published: true, publishedAt: NOW },
  });

  it('does nothing when no event waits', async () => {
    waiting = [];
    await expect(publishRound()).resolves.toBe(RoundOutcome.Done);
    expect(send).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('sends the next event of a resource only after the one before', async () => {
    waiting = [outboxEvent(1), outboxEvent(2), outboxEvent(3, 2)];
    const confirm: (() => void)[] = [];
    send.mockImplementation(
      () => new Promise<void>((resolve) => confirm.push(resolve)),
    );

    const round = publishRound();
    await new Promise(setImmediate);
    expect(sentSequences()).toEqual(['1', '3']);
    confirm.forEach((resolve) => resolve());
    await new Promise(setImmediate);
    expect(sentSequences()).toEqual(['1', '3', '2']);
    confirm.forEach((resolve) => resolve());

    await expect(round).resolves.toBe(RoundOutcome.Done);
    expect(updates).toEqual([published(...waiting)]);
  });

  it('holds back only the resource of a refused event', async () => {
    const refused = outboxEvent(2, 1, { attempts: 1 });
    waiting = [outboxEvent(1), refused, outboxEvent(3), outboxEvent(4, 2)];
    send.mockImplementation(async ({ eventId }) => {
      if (eventId === refused.id) throw new EventRefusedError(eventId, null);
    });

    await expect(publishRound()).resolves.toBe(RoundOutcome.Done);

    expect(sentSequences()).not.toContain('3');
    expect(updates).toEqual([
      published(waiting[0]!, waiting[3]!),
      {
        ids: [refused.id],
        values: {
          attempts: 2,
          nextAttemptAt: new Date(NOW.getTime() + 20_000),
        },
      },
    ]);
  });

  it('treats an event in the wrong format like a refused one', async () => {
    waiting = [outboxEvent(1, 1, { payload: [] }), outboxEvent(2, 2)];
    await expect(publishRound()).resolves.toBe(RoundOutcome.Done);
    expect(sentSequences()).toEqual(['2']);
    expect(updates).toMatchObject([
      published(waiting[1]!),
      { ids: [waiting[0]!.id], values: { attempts: 1 } },
    ]);
  });

  it('stops every resource when Kafka is not available', async () => {
    waiting = [
      outboxEvent(1),
      outboxEvent(2, 2),
      outboxEvent(3),
      outboxEvent(4, 2),
    ];
    send.mockImplementation(async ({ sequence }) => {
      if (sequence === '1') throw new KafkaUnavailableError(null);
      await new Promise(setImmediate);
    });

    await expect(publishRound()).resolves.toBe(RoundOutcome.KafkaUnavailable);

    expect(sentSequences()).toEqual(['1', '2']);
    // What Kafka confirmed is saved, and the others do not count as refused.
    expect(updates).toEqual([published(waiting[1]!)]);
  });

  it('finishes the current event when it is stopped', async () => {
    waiting = [outboxEvent(1), outboxEvent(2)];
    const stop = new AbortController();
    send.mockImplementation(async () => stop.abort());

    await publishRound(stop.signal);

    expect(sentSequences()).toEqual(['1']);
    expect(updates).toEqual([published(waiting[0]!)]);
  });

  it('sends nothing new after the time limit of a round', async () => {
    const startedAt = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(startedAt);
    waiting = [outboxEvent(1), outboxEvent(2), outboxEvent(3)];
    send.mockImplementation(async ({ sequence }) => {
      clock.mockReturnValue(startedAt + (sequence === '1' ? 9_999 : 10_000));
    });

    await publishRound();

    expect(sentSequences()).toEqual(['1', '2']);
  });

  it.each([
    ['100 events', Array.from({ length: 100 }, (_, i) => outboxEvent(i))],
    ['20 resources', Array.from({ length: 20 }, (_, i) => outboxEvent(i, i))],
  ])('reports a full round after %s', async (_, events) => {
    waiting = events;
    await expect(publishRound()).resolves.toBe(RoundOutcome.Full);
  });
});
