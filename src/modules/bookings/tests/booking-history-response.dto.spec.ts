import { bookingHistoryResponseSchema } from '../dtos/booking-history-response.dto';

describe('bookingHistoryResponseSchema', () => {
  const bookingId = '0197a000-0000-7000-8000-00000000000a';
  const event = {
    type: 'booking.created',
    recordedAt: new Date('2030-01-01T10:00:00Z'),
  };

  it('leaves out every other column', () => {
    const saved = { ...event, sequence: 7n, payload: { status: 'PENDING' } };
    expect(
      bookingHistoryResponseSchema.parse({ bookingId, events: [saved] }),
    ).toEqual({ bookingId, events: [event] });
  });

  it('accepts a booking whose events have not arrived yet', () => {
    const empty = { bookingId, events: [] };
    expect(bookingHistoryResponseSchema.parse(empty)).toEqual(empty);
  });
});
