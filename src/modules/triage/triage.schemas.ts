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
    "too_many_items",
    "catalog_incomplete",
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

// A contract value copied exactly as written: untrusted text, never converted.
const writtenText = z.string().max(500).nullable();

export const MAX_AMENDMENTS = 10;

const amendmentReadingFields = {
  signingDate: writtenText,
  end: writtenText,
  minMonthlyVolume: writtenText,
};

const contractReadingFields = {
  number: writtenText,
  customerName: writtenText,
  customerCnpj: writtenText,
  signingDate: writtenText,
  start: writtenText,
  end: writtenText,
  term: writtenText,
  noticePeriod: writtenText,
  paymentTerms: writtenText,
  minMonthlyVolume: writtenText,
  renewal: writtenText,
  statesAutomaticRenewal: z.boolean(),
};

// What the model may answer as its contract reading. Unknown fields are dropped.
export const contractReadingAnswerSchema = z.object({
  ...contractReadingFields,
  amendments: z.array(z.object(amendmentReadingFields)).max(MAX_AMENDMENTS),
});

const contractReadingSchema = z.strictObject({
  ...contractReadingFields,
  amendments: z
    .array(z.strictObject(amendmentReadingFields))
    .max(MAX_AMENDMENTS),
});

export const proposalFieldSchema = z.enum([
  "number",
  "customer",
  "startDate",
  "endDate",
  "noticeDays",
  "paymentTerms",
  "minVolumeCents",
]);

export const proposalWarningCodeSchema = z.enum([
  "missing",
  "not_converted",
  "end_date_from_term",
  "start_date_from_signing",
  "amendment_applied",
  "amendment_order_uncertain",
  "end_before_start",
]);

export const contractProposalSchema = z.strictObject({
  asWritten: contractReadingSchema,
  proposed: z.strictObject({
    number: z.string().nullable(),
    customer: triageCustomerDecisionSchema,
    startDate: z.iso.date().nullable(),
    endDate: z.iso.date().nullable(),
    noticeDays: z.int().nonnegative().nullable(),
    noticeDeadline: z.iso.date().nullable(),
    autoRenew: z.boolean(),
    hasAmendment: z.boolean(),
    paymentTerms: z.string().nullable(),
    minVolumeCents: z.int().nonnegative().nullable(),
  }),
  warnings: z.array(
    z.strictObject({
      code: proposalWarningCodeSchema,
      field: proposalFieldSchema.nullable(),
    }),
  ),
});

export const triageResultSchema = z.strictObject({
  classification: z.enum(["order", "contract", "other"]),
  reason: z.string().min(1),
  customer: triageCustomerDecisionSchema,
  notes: z.array(z.string()),
  steps: z.array(triageStepSchema),
  // Null unless the classification is contract. The only part of the result
  // with dates and amounts, all computed by code (RN-19).
  contractProposal: contractProposalSchema.nullable(),
  // Null unless the classification is order. Lines as written, linked to the
  // catalog by code; nothing is saved (S3-02).
  orderProposal: orderProposalSchema.nullable(),
});

export type TriageResultBody = z.infer<typeof triageResultSchema>;

export const agentRunsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const microcentsSchema = z.number().int().min(0).nullable();

const agentRunSchema = z.strictObject({
  id: z.string(),
  startedAt: z.iso.datetime(),
  documentType: z.enum(["order", "contract", "other"]).nullable(),
  result: z.enum([
    "success",
    "unreadable_pdf",
    "timeout",
    "invalid_answer",
    "turns_exhausted",
    "provider_error",
    "internal_error",
  ]),
  toolsCalled: z.array(z.string()),
  toolsRefused: z
    .array(z.string())
    .describe(
      "Names the model asked for that are not offered, cut to 64 characters. Untrusted text: show it as plain text.",
    ),
  // No lower bound: a server clock set back must not hide the whole history.
  durationMs: z.number().int(),
  steps: z.number().int().min(0).describe("Model calls that answered."),
  documentSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable()
    .describe(
      "SHA-256 of the PDF, hex: names the document without its content. Null for runs saved before it was recorded.",
    ),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  estimatedCostMicrocents: microcentsSchema.describe(
    "Millionths of a US dollar cent (the provider bills in USD); null when the prices were not configured.",
  ),
});

// The average comes first: it is the headline figure.
export const agentRunHistorySchema = z.strictObject({
  averageCostPerDocumentMicrocents: microcentsSchema.describe(
    "Millionths of a US dollar cent, over every run with a cost; null when none has one.",
  ),
  runs: z.array(agentRunSchema),
});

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
