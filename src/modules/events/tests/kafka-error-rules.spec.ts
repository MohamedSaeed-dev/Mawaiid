import { KafkaJS } from '@confluentinc/kafka-javascript';
import { isFatal, isRefusal } from '../rules/kafka-error-rules';

const { ErrorCodes, KafkaJSError } = KafkaJS;
const errorWith = (code: number) => new KafkaJSError('test', { code });

describe('Kafka error rules', () => {
  it.each([
    ['a message that is too large', ErrorCodes.ERR_MSG_SIZE_TOO_LARGE, true],
    ['a record that is not valid', ErrorCodes.ERR_INVALID_RECORD, true],
    ['a send that took too long', ErrorCodes.ERR__MSG_TIMED_OUT, false],
    ['a broken connection', ErrorCodes.ERR__TRANSPORT, false],
  ])('knows whether %s is a refusal', (_name, code, expected) => {
    expect(isRefusal(errorWith(code))).toBe(expected);
  });

  it('knows when a producer must be replaced', () => {
    expect(isFatal(errorWith(ErrorCodes.ERR__FATAL))).toBe(true);
    expect(isFatal(errorWith(ErrorCodes.ERR__MSG_TIMED_OUT))).toBe(false);
  });

  it('treats any other error as neither', () => {
    for (const error of [new Error('test'), 'test', undefined]) {
      expect(isRefusal(error)).toBe(false);
      expect(isFatal(error)).toBe(false);
    }
  });
});
