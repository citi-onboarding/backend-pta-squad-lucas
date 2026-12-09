import { z } from "../../shared/http/openapi-zod.js";

const filterText = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((text) => !text.includes("\0"));
export const churnRiskQuerySchema = z.strictObject({
  sellerId: filterText.optional(),
  segment: filterText.optional(),
});

export const churnContactParamsSchema = z.strictObject({
  customerCode: filterText,
});

const personSchema = z.strictObject({ id: z.string(), name: z.string() });
export const churnContactSchema = z.strictObject({
  contactedAt: z.iso.datetime(),
  recordedBy: personSchema,
});

const churnRiskItemSchema = z.strictObject({
  customerId: z.uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  segment: z.string(),
  seller: personSchema.nullable(),
  band: z.enum(["HIGH", "MEDIUM"]),
  probability: z.number().min(0).max(1),
  mainReason: z.string(),
  calculatedAt: z.iso.datetime(),
  lastPurchaseDate: z.iso.date().nullable(),
  revenue12mCents: z.int(),
  contact: churnContactSchema.nullable(),
});

export const churnRiskListSchema = z.strictObject({
  items: z.array(churnRiskItemSchema),
  sellers: z.array(personSchema),
  segments: z.array(z.string()),
  calculatedAt: z.iso.datetime().nullable(),
});

export type ChurnRiskQuery = z.infer<typeof churnRiskQuerySchema>;
export type ChurnRiskList = z.infer<typeof churnRiskListSchema>;
export type ChurnContact = z.infer<typeof churnContactSchema>;
