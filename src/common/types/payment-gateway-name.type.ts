import type { PAYMENT_GATEWAY_NAMES } from '../constants/payment-gateway.constants';

export type PaymentGatewayName = (typeof PAYMENT_GATEWAY_NAMES)[number];
