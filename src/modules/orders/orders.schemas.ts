import { z } from "../../shared/http/openapi-zod.js";

// Largest value of the integer columns that store quantities and cents.
export const MAX_STORED_INTEGER = 2_147_483_647;
export const MAX_DRAFT_ITEMS = 50;

export const createDraftBodySchema = z.strictObject({
  draftId: z.uuid(),
  customerId: z.uuid(),
});

export const listDraftsQuerySchema = z.object({
  customerId: z.uuid(),
  status: z.literal("DRAFT"),
});

export const draftParamsSchema = z.object({ id: z.uuid() });

const draftItemInputSchema = z.strictObject({
  productId: z.uuid(),
  quantity: z.int().positive().max(MAX_STORED_INTEGER),
});

export const replaceItemsBodySchema = z.strictObject({
  items: z
    .array(draftItemInputSchema)
    .max(MAX_DRAFT_ITEMS)
    .refine(
      (items) =>
        new Set(items.map((item) => item.productId)).size === items.length,
      "Each product can appear only once.",
    ),
});

export const productSearchQuerySchema = z.object({
  q: z.string().trim().default(""),
});

export const draftIdSchema = z.strictObject({ id: z.uuid() });

export const draftSummarySchema = z.strictObject({
  id: z.uuid(),
  customerId: z.uuid(),
  status: z.literal("DRAFT"),
  totalCents: z.int(),
  updatedAt: z.iso.datetime(),
});

export const draftListSchema = z.strictObject({
  orders: z.array(draftSummarySchema),
});

export const draftItemSchema = z.strictObject({
  id: z.uuid(),
  productId: z.uuid(),
  product: z.strictObject({
    erpId: z.string(),
    description: z.string(),
    unit: z.string(),
    active: z.boolean(),
  }),
  quantity: z.int().positive(),
  unitPriceCents: z.int(),
  subtotalCents: z.int(),
});

export const creditDecisionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("allowed") }),
  z.strictObject({
    kind: z.literal("customer-not-active"),
    customerStatus: z.enum(["BLOCKED", "INACTIVE", "PROSPECT"]),
  }),
  z.strictObject({
    kind: z.literal("insufficient-credit"),
    excessCents: z.int().positive(),
  }),
]);

export const creditSourceQuerySchema = z.object({
  source: z.enum(["cache", "erp"]).default("cache"),
});

// The answer of an on-request check. A block by amount carries the amounts that
// decided it. "unavailable" is not a business block: the check could not
// complete, so nothing is authorized.
export const creditCheckSchema = z.discriminatedUnion("kind", [
  creditDecisionSchema.options[0],
  creditDecisionSchema.options[1],
  z.strictObject({
    ...creditDecisionSchema.options[2].shape,
    totalCents: z.int(),
    availableCreditCents: z.int(),
  }),
  z.strictObject({ kind: z.literal("unavailable") }),
]);

export const draftOrderSchema = z.strictObject({
  ...draftSummarySchema.shape,
  sellerId: z.uuid().nullable(),
  draftRevision: z.string().min(1),
  createdAt: z.iso.datetime(),
  customer: z.strictObject({
    id: z.uuid(),
    erpId: z.string(),
    name: z.string(),
  }),
  availableCreditCents: z.int(),
  creditDecision: creditDecisionSchema,
  items: z.array(draftItemSchema),
});

export const catalogProductSchema = z.strictObject({
  id: z.uuid(),
  erpId: z.string(),
  description: z.string(),
  unit: z.string(),
  listPriceCents: z.int(),
});

export const productListSchema = z.strictObject({
  products: z.array(catalogProductSchema),
});

export type CreditDecision = z.infer<typeof creditDecisionSchema>;
export type CreditCheck = z.infer<typeof creditCheckSchema>;
export type CreditSource = z.infer<typeof creditSourceQuerySchema>["source"];
export type DraftItemInput = z.infer<typeof draftItemInputSchema>;
export type DraftSummary = z.infer<typeof draftSummarySchema>;
export type DraftOrder = z.infer<typeof draftOrderSchema>;
export type CatalogProduct = z.infer<typeof catalogProductSchema>;
