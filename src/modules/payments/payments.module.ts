import { Module } from '@nestjs/common';
import { MockPaymentGateway } from './services/mock-payment-gateway.service';
import { PaymentChecksService } from './services/payment-checks.service';
import { PaymentGatewaysService } from './services/payment-gateways.service';
import { PaymentsService } from './services/payments.service';

/** Owns payments and the gateways that handle them. Only a mock exists. */
@Module({
  providers: [
    MockPaymentGateway,
    PaymentChecksService,
    PaymentGatewaysService,
    PaymentsService,
  ],
  exports: [PaymentChecksService, PaymentsService],
})
export class PaymentsModule {}
