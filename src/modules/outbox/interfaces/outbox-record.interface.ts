export interface OutboxRecord {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, string | null>;
}
