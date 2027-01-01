export interface PaymentRequest {
  bookingId: string;
  /** In the currency's smallest unit, so 10.50 SAR is 1050. */
  amountMinor: number;
  currency: string;
}
