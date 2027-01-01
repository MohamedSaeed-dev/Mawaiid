export interface PaymentToStart {
  /** Our own id, which makes starting the same payment again safe. */
  paymentId: string;
  /** In the currency's smallest unit, so 10.50 SAR is 1050. */
  amountMinor: number;
  currency: string;
}
