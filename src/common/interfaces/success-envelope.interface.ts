/** The body of every successful answer. */
export interface SuccessEnvelope<Data> {
  success: true;
  statusCode: number;
  data: Data;
}
