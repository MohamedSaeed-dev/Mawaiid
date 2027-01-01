import { SqlQueryError } from '@prisma/orm-family-sql/errors';
import type { PrismaService } from '../../../core/database/services/prisma.service';
import { Secrets } from '../../../core/secrets/secrets';
import { OutboxService } from '../../outbox/services/outbox.service';
import type { BookingRequest } from '../interfaces/booking-request.interface';
import {
  BookingBusyError,
  IdempotencyKeyReusedError,
  InvalidBookingTimesError,
  TimeTakenError,
} from '../errors/booking.errors';
import { BookingsService } from '../services/bookings.service';

// How the service reacts to database errors. What happens inside the
// transaction is tested against PostgreSQL in test/integration.
describe('BookingsService', () => {
  const transaction = jest.fn();
  const service = new BookingsService(
    { client: { transaction } } as unknown as PrismaService,
    new OutboxService(),
    new Secrets(3000, 'postgresql://unused.test/db', 15),
  );
  const request: BookingRequest = {
    resourceId: '0197a000-0000-7000-8000-00000000000a',
    idempotencyKey: '0197a000-0000-7000-8000-00000000000b',
    startsAt: new Date('2030-01-01T10:00:00Z'),
    endsAt: new Date('2030-01-01T11:00:00Z'),
  };
  const deadlock = new SqlQueryError('deadlock', { sqlState: '40P01' });

  beforeEach(() => {
    transaction.mockReset();
  });

  it('rejects an invalid length without using the database', async () => {
    await expect(
      service.create({ ...request, endsAt: request.startsAt }),
    ).rejects.toThrow(InvalidBookingTimesError);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('runs the whole transaction again after a deadlock', async () => {
    const result = { booking: {}, created: true };
    transaction
      .mockRejectedValueOnce(deadlock)
      .mockRejectedValueOnce(deadlock)
      .mockResolvedValueOnce(result);
    await expect(service.create(request)).resolves.toBe(result);
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('gives up after two retries', async () => {
    transaction.mockRejectedValue(deadlock);
    await expect(service.create(request)).rejects.toThrow(BookingBusyError);
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['a lock timeout', { sqlState: '55P03' }, BookingBusyError],
    [
      'an overlap',
      { sqlState: '23P01', constraint: 'booking_no_overlap' },
      TimeTakenError,
    ],
    [
      'a repeated key',
      { sqlState: '23505', constraint: 'booking_idempotency_key_key' },
      IdempotencyKeyReusedError,
    ],
  ])('translates %s and does not retry', async (_name, options, expected) => {
    transaction.mockRejectedValue(new SqlQueryError('failed', options));
    await expect(service.create(request)).rejects.toThrow(expected);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('passes on an error it does not know', async () => {
    const error = new Error('connection lost');
    transaction.mockRejectedValue(error);
    await expect(service.create(request)).rejects.toBe(error);
  });
});
