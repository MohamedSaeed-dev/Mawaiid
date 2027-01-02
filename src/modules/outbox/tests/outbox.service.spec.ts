import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import { OutboxService } from '../services/outbox.service';

describe('OutboxService', () => {
  const createAll = jest.fn();
  const tx = {
    orm: { public: { OutboxEvent: { createAll } } },
  } as unknown as PrismaTransaction;
  const event = (aggregateId: string) => ({
    resourceId: '0197a000-0000-7000-8000-00000000000b',
    aggregateType: 'booking',
    aggregateId,
    eventType: 'booking.expired',
    payload: { status: 'EXPIRED', expiresAt: null },
  });

  beforeEach(() => {
    createAll.mockReset().mockResolvedValue([]);
  });

  it("writes all events in one statement of the caller's transaction", async () => {
    const events = [
      event('0197a000-0000-7000-8000-00000000000a'),
      event('0197a000-0000-7000-8000-00000000000c'),
    ];
    await new OutboxService().record(tx, events);

    expect(createAll).toHaveBeenCalledTimes(1);
    expect(createAll).toHaveBeenCalledWith(events);
  });

  it('writes nothing when there are no events', async () => {
    await new OutboxService().record(tx, []);
    expect(createAll).not.toHaveBeenCalled();
  });
});
