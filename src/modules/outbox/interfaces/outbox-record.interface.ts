export interface OutboxRecord {
  /** Events of one resource are published in the order they were recorded. */
  resourceId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, string | null>;
}
