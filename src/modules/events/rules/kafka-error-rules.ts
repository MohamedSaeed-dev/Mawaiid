import { KafkaJS } from '@confluentinc/kafka-javascript';

const { ErrorCodes } = KafkaJS;

const REFUSALS: readonly unknown[] = [
  ErrorCodes.ERR_INVALID_MSG_SIZE,
  ErrorCodes.ERR_MSG_SIZE_TOO_LARGE,
  ErrorCodes.ERR_INVALID_TIMESTAMP,
  ErrorCodes.ERR_POLICY_VIOLATION,
  ErrorCodes.ERR_INVALID_RECORD,
];

const codeOf = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

/** Whether Kafka rejected the message itself, so that others can still pass. */
export function isRefusal(error: unknown): boolean {
  return REFUSALS.includes(codeOf(error));
}

/**
 * Whether Kafka said where it stored the message. Without that, the client can
 * report success for a message that Kafka dropped as a copy and never stored.
 */
export function isStored(result?: KafkaJS.RecordMetadata): boolean {
  return Number(result?.baseOffset ?? -1) >= 0;
}

/** Whether the producer can never send again and must be replaced. */
export function isFatal(error: unknown): boolean {
  return codeOf(error) === ErrorCodes.ERR__FATAL;
}
