/** Why a person has to look at a payment. The value is the reason in the log. */
export enum PaymentMismatch {
  /** The gateway does not know a payment that we saved as paid. */
  Unknown = 'the gateway does not know the payment',
  /** The gateway has another amount or currency than we do. */
  OtherAmount = 'the gateway has another amount or currency',
  /** The gateway's status can never follow the one that we saved. */
  ContradictsSaved = 'the gateway contradicts the saved status',
  /** The booking is confirmed, but its money went back to the customer. */
  RefundedOutside = 'the money was returned outside this application',
}
