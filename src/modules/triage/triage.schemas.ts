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
