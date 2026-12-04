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

export const draftOrderSchema = z.strictObject({
  ...draftSummarySchema.shape,
  sellerId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  customer: z.strictObject({
    id: z.uuid(),
    erpId: z.string(),
    name: z.string(),
  }),
  availableCreditCents: z.int(),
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

export type DraftItemInput = z.infer<typeof draftItemInputSchema>;
export type DraftSummary = z.infer<typeof draftSummarySchema>;
export type DraftOrder = z.infer<typeof draftOrderSchema>;
export type CatalogProduct = z.infer<typeof catalogProductSchema>;
