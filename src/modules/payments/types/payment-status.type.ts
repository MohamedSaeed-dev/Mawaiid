import type { Payment } from './payment.type';

/** What has happened to the money. The same for every gateway. */
export type PaymentStatus = Payment['status'];
