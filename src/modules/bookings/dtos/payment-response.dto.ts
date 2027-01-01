import { z } from 'zod';
import { PAYMENT_STATUSES } from '../../../common/constants/payment-status.constants';

/** What the API returns for a payment. Which gateway handles it is left out. */
export const paymentResponseSchema = z.object({
  id: z.uuid(),
  bookingId: z.uuid(),
  amountMinor: z.int(),
  currency: z.string(),
  status: z.enum(PAYMENT_STATUSES),
  createdAt: z.date(),
});

export type PaymentResponseDto = z.output<typeof paymentResponseSchema>;
