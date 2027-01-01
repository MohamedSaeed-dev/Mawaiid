import { Injectable } from '@nestjs/common';
import type { PaymentGatewayName } from '../../../common/types/payment-gateway-name.type';
import { Secrets } from '../../../core/secrets/secrets';
import type { PaymentGateway } from '../interfaces/payment-gateway.interface';
import { MockPaymentGateway } from './mock-payment-gateway.service';

/** Finds the gateway that handles a payment. */
@Injectable()
export class PaymentGatewaysService {
  private readonly gateways: Record<PaymentGatewayName, PaymentGateway>;

  constructor(
    private readonly secrets: Secrets,
    mock: MockPaymentGateway,
  ) {
    this.gateways = { mock };
  }

  /** The gateway for new payments, which a setting chooses. */
  get current(): PaymentGateway {
    return this.gateways[this.secrets.paymentGateway];
  }

  /**
   * The gateway where a saved payment started. It can differ from the current
   * one, because the setting can change afterwards.
   */
  named(name: string): PaymentGateway {
    const gateway = Object.values(this.gateways).find(
      (candidate) => candidate.name === name,
    );
    if (!gateway) throw new Error(`There is no payment gateway "${name}"`);
    return gateway;
  }
}
