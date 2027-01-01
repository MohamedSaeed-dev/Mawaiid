import { Secrets } from '../../../core/secrets/secrets';
import type { EventConsumerService } from '../../events/services/event-consumer.service';
import { BookingHistoryConsumerService } from '../services/booking-history-consumer.service';
import type { BookingHistoryService } from '../services/booking-history.service';

describe('BookingHistoryConsumerService', () => {
  const consume = jest.fn();
  const start = (enabled: boolean) =>
    new BookingHistoryConsumerService(
      new Secrets(
        3000,
        'postgresql://unused.test/db',
        15,
        'mock',
        ['127.0.0.1:1'],
        enabled,
      ),
      { consume } as unknown as EventConsumerService,
      {} as BookingHistoryService,
      'test-group',
    ).onApplicationBootstrap();

  beforeEach(() => {
    consume.mockReset();
  });

  it('reads events as its own group', () => {
    start(true);
    expect(consume).toHaveBeenCalledWith('test-group', expect.any(Function));
  });

  it('reads nothing when the setting is off', () => {
    start(false);
    expect(consume).not.toHaveBeenCalled();
  });
});
