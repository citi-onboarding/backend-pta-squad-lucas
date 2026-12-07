import { z } from "../../shared/http/openapi-zod.js";

// The single source of the triage contract: the same schemas validate the
// result before it is sent and generate the OpenAPI document. They are not
// registered as named components, so the published result is spelled out inline.

export const triageCustomerSchema = z.strictObject({
  id: z.string(),
  erpId: z.string(),
  name: z.string(),
  cnpj: z.string(),
});

export const triageCustomerDecisionSchema = z.strictObject({
  outcome: z.enum(["confirmed", "needs_choice", "not_found"]),
  match: triageCustomerSchema.nullable(),
  options: z.array(triageCustomerSchema).max(10),
});

export const triageStepSchema = z.strictObject({
  kind: z.enum(["read", "query", "conclusion"]),
  description: z.string().min(1),
});

const orderLineAsWrittenSchema = z.strictObject({
  code: z.string().nullable(),
  description: z.string(),
  quantity: z.string().nullable(),
  unit: z.string().nullable(),
  unitPrice: z.string().nullable(),
  excerpt: z.string(),
});

const orderCandidateSchema = z.strictObject({
  productId: z.string(),
  erpId: z.string(),
  description: z.string(),
  unit: z.string(),
  listPriceCents: z.number().int(),
  active: z.boolean(),
  unitMatches: z.boolean(),
});

const orderLineSchema = z.strictObject({
  asWritten: orderLineAsWrittenSchema,
  status: z.enum([
    "linked",
    "needs_choice",
    "not_found",
    "inactive_product",
    "unit_mismatch",
    "invalid_quantity",
  ]),
  quantity: z.number().int().nullable(),
  printedUnitPriceCents: z.number().int().nullable(),
  priceDiffers: z.boolean(),
  candidates: z.array(orderCandidateSchema),
});

const orderItemSchema = z.strictObject({
  productId: z.string(),
  erpId: z.string(),
  description: z.string(),
  unit: z.string(),
  quantity: z.number().int(),
  listPriceCents: z.number().int(),
  subtotalCents: z.number().int(),
  lineIndexes: z.array(z.number().int()),
  needsSumConfirmation: z.boolean(),
});

const orderCustomerCheckSchema = z.strictObject({
  customerId: z.string(),
  status: z.string(),
  availableCreditCents: z.number().int(),
  overdueCount: z.number().int(),
  overdueTotalCents: z.number().int(),
});

const orderAlertSchema = z.strictObject({
  code: z.enum([
    "customer_not_active",
    "over_credit_limit",
    "overdue_receivables",
    "inactive_product",
    "price_differs",
  ]),
  customerId: z.string().nullable(),
  lineIndex: z.number().int().nullable(),
});

export const orderProposalSchema = z.strictObject({
  lines: z.array(orderLineSchema),
  items: z.array(orderItemSchema),
  proposedTotalCents: z.number().int(),
  customerChecks: z.array(orderCustomerCheckSchema),
  alerts: z.array(orderAlertSchema),
});

export const triageResultSchema = z.strictObject({
  classification: z.enum(["order", "contract", "other"]),
  reason: z.string().min(1),
  customer: triageCustomerDecisionSchema,
  notes: z.array(z.string()),
  steps: z.array(triageStepSchema),
  orderProposal: orderProposalSchema.nullable(),
});

export type TriageResultBody = z.infer<typeof triageResultSchema>;

// Documentation of the multipart body. The file itself is read by multer and
// then checked with `uploadedFileSchema` below.
export const triageUploadBodySchema = z.strictObject({
  file: z
    .string()
    .openapi({ type: "string", format: "binary" })
    .describe("The PDF to triage, up to 10 MiB."),
});

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// What the upload handler reads from multer, checked before the service sees
// it. An empty file and a file of exactly the limit pass on purpose: the file
// check answers them, not this schema.
export const uploadedFileSchema = z.object({
  buffer: z.instanceof(Buffer),
  mimetype: z.string(),
  size: z.number().int().min(0).max(MAX_UPLOAD_BYTES),
});
