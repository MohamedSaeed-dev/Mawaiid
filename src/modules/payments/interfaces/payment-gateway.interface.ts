import type { PaymentGatewayName } from '../../../common/types/payment-gateway-name.type';
import type { PaymentStatus } from '../types/payment-status.type';
import type { GatewayPayment } from './gateway-payment.interface';
import type { PaymentToStart } from './payment-to-start.interface';

/**
 * What the application needs from a payment gateway. Nothing outside an
 * implementation may depend on a gateway's own statuses, errors or data.
 *
 * Every operation is safe to repeat. It throws PaymentGatewayUnavailableError
 * when the same call may work later, and PaymentRefusedError when it never
 * will. Never call one while a resource is locked: a slow gateway would block
 * every booking of that resource.
 *
 * No operation may hang. Every implementation limits each one with a
 * configurable timeout, and throws PaymentGatewayUnavailableError when it is
 * exceeded. The gateway may still have done what it was asked.
 */
export interface PaymentGateway {
  readonly name: PaymentGatewayName;

  /** Prepares a payment for the customer. Returns the gateway's id for it. */
  start(payment: PaymentToStart): Promise<string>;

  /**
   * Once the customer has paid, the status is RESERVED, or COLLECTED at a
   * gateway that cannot reserve an amount.
   */
  read(gatewayPaymentId: string): Promise<GatewayPayment>;

  /** Charges a reserved amount. Does nothing if it is already collected. */
  collect(gatewayPaymentId: string): Promise<void>;

  /**
   * Releases a reserved amount or refunds a collected one, in full. Returns the
   * status afterwards, which is unchanged if there was nothing to give back.
   */
  giveBack(gatewayPaymentId: string): Promise<PaymentStatus>;
}
