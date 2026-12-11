import { z } from "../../shared/http/openapi-zod.js";
import { orderStatusSchema } from "./order-send.schemas.js";

export const MAX_FINANCE_TEXT = 500;

// Trimmed first, so that blank text is refused.
const financeText = z.string().trim().min(1).max(MAX_FINANCE_TEXT);

export const forwardBodySchema = z.strictObject({
  draftRevision: z.string().min(1),
  justification: financeText,
  priceConfirmationId: z.string().min(1).optional(),
});

export const rejectBodySchema = z.strictObject({
  reason: financeText,
});

export const forwardResultSchema = z.strictObject({
  orderId: z.uuid(),
  status: orderStatusSchema,
  justification: z.string(),
});

export const rejectResultSchema = z.strictObject({
  orderId: z.uuid(),
  status: orderStatusSchema,
  rejectionReason: z.string(),
});

const namedUserSchema = z.strictObject({ id: z.uuid(), name: z.string() });

// Amounts as recorded by the credit refusal that blocked the order.
export const financeQueueEntrySchema = z.strictObject({
  id: z.uuid(),
  status: orderStatusSchema,
  nextAction: z.enum(["none", "wait", "retry-send", "reconcile"]),
  customer: z.strictObject({
    id: z.uuid(),
    erpId: z.string(),
    name: z.string(),
  }),
  seller: namedUserSchema.nullable(),
  totalCents: z.int(),
  availableCreditCents: z.int().nullable(),
  excessCents: z.int().nullable(),
  justification: z.string().nullable(),
  forwardedAt: z.iso.datetime().nullable(),
  forwardedBy: namedUserSchema.nullable(),
});

export const financeQueueSchema = z.strictObject({
  orders: z.array(financeQueueEntrySchema),
});

export type ForwardBody = z.infer<typeof forwardBodySchema>;
export type RejectBody = z.infer<typeof rejectBodySchema>;
export type ForwardResult = z.infer<typeof forwardResultSchema>;
export type RejectResult = z.infer<typeof rejectResultSchema>;
export type FinanceQueue = z.infer<typeof financeQueueSchema>;
export type FinanceQueueEntry = z.infer<typeof financeQueueEntrySchema>;
