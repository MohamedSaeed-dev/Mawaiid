/** Why a gateway's answer cannot be saved. A person has to look at it. */
export enum PaymentMismatch {
  /** The gateway does not know a payment that it has reserved or collected. */
  UnknownPayment = 'UNKNOWN_PAYMENT',
  /** The gateway has the payment with another amount or currency. */
  OtherAmount = 'OTHER_AMOUNT',
  /** The gateway reports a status that the saved one cannot change to. */
  OtherStatus = 'OTHER_STATUS',
}
