import { SqlQueryError } from '@prisma/orm-family-sql/errors';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import type { EventMessageDto } from '../../events/dtos/event-message.dto';
import { UnreadableEventError } from '../../events/errors/events.errors';
import { BookingHistoryService } from '../services/booking-history.service';

const event: EventMessageDto = {
  eventId: '0197a000-0000-7000-8000-00000000000a',
  eventType: 'booking.created',
  sequence: '9007199254740993',
  resourceId: '0197a000-0000-7000-8000-00000000000b',
  recordedAt: '2027-01-01T10:00:00.000Z',
  payload: { bookingId: '0197a000-0000-7000-8000-00000000000c' },
};

// Which events it accepts. Repeated events are tested against PostgreSQL and
// Kafka in test/integration.
describe('BookingHistoryService', () => {
  const createAndCount = jest.fn();
  const history = new BookingHistoryService({
    client: { orm: { public: { BookingHistory: { createAndCount } } } },
  } as unknown as PrismaService);

  beforeEach(() => {
    createAndCount.mockReset();
  });

  it('saves the event with its exact sequence', async () => {
    await history.record(event);
    expect(createAndCount).toHaveBeenCalledWith(
      [
        {
          eventId: event.eventId,
          bookingId: event.payload['bookingId'],
          eventType: 'booking.created',
          // One more than JavaScript numbers hold exactly.
          sequence: 9007199254740993n,
          recordedAt: new Date('2027-01-01T10:00:00Z'),
        },
      ],
      { onConflict: 'skip', conflictOn: ['eventId'] },
    );
  });

  it.each<EventMessageDto['payload']>([
    {},
    { bookingId: null },
    { bookingId: 'court' },
  ])('calls an event with the payload %j unreadable', async (payload) => {
    await expect(history.record({ ...event, payload })).rejects.toThrow(
      UnreadableEventError,
    );
    expect(createAndCount).not.toHaveBeenCalled();
  });

  it('calls an event that the database can never hold unreadable', async () => {
    createAndCount.mockRejectedValue(
      new SqlQueryError('out of range', { sqlState: '22003' }),
    );
    await expect(history.record(event)).rejects.toThrow(UnreadableEventError);
  });

  it.each([
    new SqlQueryError('deadlock', { sqlState: '40P01' }),
    new Error('connection lost'),
  ])('passes on %p, so that the event is tried again', async (error) => {
    createAndCount.mockRejectedValue(error);
    await expect(history.record(event)).rejects.toBe(error);
  });
});
