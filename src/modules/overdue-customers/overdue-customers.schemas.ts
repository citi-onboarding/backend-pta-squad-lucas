import { z } from "../../shared/http/openapi-zod.js";

export const overdueCustomersQuerySchema = z.strictObject({
  sellerId: z.string().trim().min(1).optional(),
});

export const overdueSellerSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
});

export const overdueReceivableItemSchema = z.strictObject({
  erpId: z.int().positive(),
  installment: z.string(),
  dueDate: z.iso.date(),
  daysLate: z.int().positive(),
  amountCents: z.int().nonnegative(),
});

export const overdueCustomerItemSchema = z.strictObject({
  customer: z.strictObject({
    id: z.string(),
    code: z.string(),
    name: z.string(),
  }),
  seller: overdueSellerSchema.nullable(),
  overdueCents: z.int().nonnegative(),
  maxDaysLate: z.int().positive(),
  receivables: z.array(overdueReceivableItemSchema),
});

export const overdueCustomersResponseSchema = z.strictObject({
  sellers: z.array(overdueSellerSchema),
  items: z.array(overdueCustomerItemSchema),
});
