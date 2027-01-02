import { SqlQueryError } from '@prisma/orm-family-sql/errors';
import { Secrets } from '../../../core/secrets/secrets';
import { OutboxService } from '../../outbox/services/outbox.service';
import type { BookingRequest } from '../interfaces/booking-request.interface';
import {
  IdempotencyKeyReusedError,
  InvalidBookingTimesError,
  TimeTakenError,
} from '../errors/booking.errors';
import { BookingEventsService } from '../services/booking-events.service';
import { BookingsService } from '../services/bookings.service';
import type { HoldExpiryService } from '../services/hold-expiry.service';
import type { ResourceTransactionService } from '../services/resource-transaction.service';

// How the service reacts to database errors. What happens inside the
// transaction is tested against PostgreSQL in test/integration.
describe('BookingsService', () => {
  const run = jest.fn();
  const service = new BookingsService(
    { run } as unknown as ResourceTransactionService,
    new BookingEventsService(new OutboxService()),
    {} as HoldExpiryService,
    new Secrets(3000, 'postgresql://unused.test/db', 15, 'mock', [
      '127.0.0.1:1',
    ]),
  );
  const request: BookingRequest = {
    userId: '0197a000-0000-7000-8000-00000000000d',
    resourceId: '0197a000-0000-7000-8000-00000000000a',
    idempotencyKey: '0197a000-0000-7000-8000-00000000000b',
    startsAt: new Date('2030-01-01T10:00:00Z'),
    endsAt: new Date('2030-01-01T11:00:00Z'),
  };

  beforeEach(() => {
    run.mockReset();
  });

  it('rejects an invalid length without using the database', async () => {
    await expect(
      service.create({ ...request, endsAt: request.startsAt }),
    ).rejects.toThrow(InvalidBookingTimesError);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an overlap',
      { sqlState: '23P01', constraint: 'booking_no_overlap' },
      TimeTakenError,
    ],
    [
      'a repeated key',
      { sqlState: '23505', constraint: 'bookings_user_id_idempotency_key_key' },
      IdempotencyKeyReusedError,
    ],
  ])('translates %s', async (_name, options, expected) => {
    run.mockRejectedValue(new SqlQueryError('failed', options));
    await expect(service.create(request)).rejects.toThrow(expected);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('passes on an error it does not know', async () => {
    const error = new Error('connection lost');
    run.mockRejectedValue(error);
    await expect(service.create(request)).rejects.toBe(error);
  });
});
