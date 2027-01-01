import { Module } from '@nestjs/common';
import { MockPaymentGateway } from './services/mock-payment-gateway.service';
import { PaymentGatewaysService } from './services/payment-gateways.service';

/** Owns payments and the gateways that handle them. Only a mock exists. */
@Module({
  providers: [MockPaymentGateway, PaymentGatewaysService],
  exports: [PaymentGatewaysService],
})
export class PaymentsModule {}
