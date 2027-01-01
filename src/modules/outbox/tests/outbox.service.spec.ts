import type { PrismaTransaction } from '../../../core/database/types/prisma-transaction.type';
import { OutboxService } from '../services/outbox.service';

describe('OutboxService', () => {
  it("writes the event through the caller's transaction", async () => {
    const create = jest.fn().mockResolvedValue({});
    const tx = {
      orm: { public: { OutboxEvent: { create } } },
    } as unknown as PrismaTransaction;
    const event = {
      resourceId: '0197a000-0000-7000-8000-00000000000b',
      aggregateType: 'booking',
      aggregateId: '0197a000-0000-7000-8000-00000000000a',
      eventType: 'booking.created',
      payload: { status: 'PENDING', expiresAt: null },
    };

    await new OutboxService().record(tx, event);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(event);
  });
});
