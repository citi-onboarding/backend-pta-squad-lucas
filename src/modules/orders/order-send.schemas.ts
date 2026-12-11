import { z } from "../../shared/http/openapi-zod.js";
import { creditCheckSchema } from "./orders.schemas.js";

export const PROBLEM_PREFIX = "urn:distrilux:problem:";

export const sendBodySchema = z.strictObject({
  draftRevision: z.string().min(1).optional(),
  priceConfirmationId: z.string().min(1).optional(),
});

export const orderStatusSchema = z.enum([
  "DRAFT",
  "SENDING",
  "SEND_ERROR",
  "SENT_TO_ERP",
  "CREDIT_BLOCKED",
  "AWAITING_FINANCE",
  "APPROVED",
  "REJECTED",
]);

const priceLineSchema = z.strictObject({
  productId: z.uuid(),
  oldUnitPriceCents: z.int(),
  newUnitPriceCents: z.int(),
});

// The review as stored; the total always comes from the order.
export const priceReviewSchema = z.strictObject({
  confirmationId: z.string().min(1),
  items: z.array(priceLineSchema),
});

export const priceChangeSchema = z.strictObject({
  ...priceReviewSchema.shape,
  totalCents: z.int(),
});

export const blockedCreditSchema = z.discriminatedUnion("kind", [
  creditCheckSchema.options[1],
  creditCheckSchema.options[2],
]);

export const violationSchema = z.strictObject({
  code: z.enum([
    "empty",
    "too-many-items",
    "quantity-out-of-range",
    "product-unavailable",
  ]),
  productId: z.uuid().nullable(),
});

export const refusalReasonSchema = z.strictObject({
  code: z.enum(["customer", "product", "quantity", "items", "other"]),
  productId: z.uuid().nullable(),
});

const refusedOutcomeSchema = z.strictObject({
  code: z.literal("order-erp-refused"),
  reasons: z.array(refusalReasonSchema).min(1),
});

const plainOutcome = (
  code: "order-send-unavailable" | "order-send-uncertain",
) => z.strictObject({ code: z.literal(code) });

const creditOutcomeSchema = z.strictObject({
  code: z.literal("order-credit-blocked"),
  creditDecision: blockedCreditSchema,
});

const itemsOutcomeSchema = z.strictObject({
  code: z.literal("order-items-invalid"),
  violations: z.array(violationSchema).min(1),
});

// The outcome as stored; a price change takes its review from the order.
export const storedOutcomeSchema = z.discriminatedUnion("code", [
  z.strictObject({ code: z.literal("order-price-changed") }),
  creditOutcomeSchema,
  itemsOutcomeSchema,
  refusedOutcomeSchema,
  plainOutcome("order-send-unavailable"),
  plainOutcome("order-send-uncertain"),
]);

export const outcomeSchema = z.discriminatedUnion("code", [
  z.strictObject({
    code: z.literal("order-price-changed"),
    priceChange: priceChangeSchema,
  }),
  creditOutcomeSchema,
  itemsOutcomeSchema,
  refusedOutcomeSchema,
  plainOutcome("order-send-unavailable"),
  plainOutcome("order-send-uncertain"),
]);

export const sendResultSchema = z.strictObject({
  orderId: z.uuid(),
  status: orderStatusSchema,
  draftRevision: z.string().min(1).nullable(),
  erpOrderNumber: z.int().nullable(),
  reviewedTotalCents: z.int(),
  erpTotalCents: z.int().nullable(),
  erpPriceDiffers: z.boolean(),
  nextAction: z.enum(["none", "wait", "retry-send", "reconcile"]),
  // True while finance approved the order; then only finance resends it.
  financeApproved: z.boolean(),
  priceChange: priceChangeSchema.nullable(),
  outcome: outcomeSchema.nullable(),
  history: z.array(
    z.strictObject({
      previousStatus: orderStatusSchema.nullable(),
      nextStatus: orderStatusSchema,
      actorId: z.uuid(),
      occurredAt: z.iso.datetime({ offset: true }),
      reason: z.string().nullable(),
      priceDifference: z
        .strictObject({
          reviewedTotalCents: z.int(),
          erpTotalCents: z.int(),
          differenceCents: z.int(),
        })
        .nullable(),
    }),
  ),
});

const problemShape = {
  title: z.string(),
  status: z.int(),
  detail: z.string(),
  instance: z.string(),
  requestId: z.string(),
};

export const sendConflictSchema = z.object({
  ...problemShape,
  type: z.enum([
    `${PROBLEM_PREFIX}order-draft-changed`,
    `${PROBLEM_PREFIX}order-not-editable`,
    `${PROBLEM_PREFIX}order-finance-resend`,
    `${PROBLEM_PREFIX}order-price-changed`,
    `${PROBLEM_PREFIX}order-credit-blocked`,
    `${PROBLEM_PREFIX}order-items-invalid`,
    `${PROBLEM_PREFIX}order-erp-refused`,
  ]),
  priceChange: priceChangeSchema.optional(),
  creditDecision: blockedCreditSchema.optional(),
  violations: z.array(violationSchema).optional(),
  reasons: z.array(refusalReasonSchema).optional(),
});

export const sendUnavailableSchema = z.object({
  ...problemShape,
  type: z.enum([
    `${PROBLEM_PREFIX}order-send-unavailable`,
    `${PROBLEM_PREFIX}order-send-uncertain`,
  ]),
});

export const sendRateLimitedSchema = z.object({
  ...problemShape,
  type: z.literal(`${PROBLEM_PREFIX}order-send-rate-limited`),
});

export type SendBody = z.infer<typeof sendBodySchema>;
export type OrderStatus = z.infer<typeof orderStatusSchema>;
export type PriceReview = z.infer<typeof priceReviewSchema>;
export type RefusalReason = z.infer<typeof refusalReasonSchema>;
export type Violation = z.infer<typeof violationSchema>;
export type StoredOutcome = z.infer<typeof storedOutcomeSchema>;
export type SendResult = z.infer<typeof sendResultSchema>;
