/** Any reason why a payment gateway did not do what it was asked. */
export abstract class PaymentGatewayError extends Error {}

/** The gateway did not answer, or had a problem. The same call may work later. */
export class PaymentGatewayUnavailableError extends PaymentGatewayError {
  constructor(cause?: unknown) {
    super('The payment gateway is not available', { cause });
  }
}

/** The gateway's final answer is no. The same call never works later. */
export class PaymentRefusedError extends PaymentGatewayError {}
