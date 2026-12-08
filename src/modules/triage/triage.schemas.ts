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

export const triageResultSchema = z.strictObject({
  classification: z.enum(["order", "contract", "other"]),
  reason: z.string().min(1),
  customer: triageCustomerDecisionSchema,
  notes: z.array(z.string()),
  steps: z.array(triageStepSchema),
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
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  estimatedCostMicrocents: microcentsSchema.describe(
    "Millionths of a cent; null when the prices were not configured.",
  ),
});

// The average comes first: it is the headline figure.
export const agentRunHistorySchema = z.strictObject({
  averageCostPerDocumentMicrocents: microcentsSchema.describe(
    "Millionths of a cent, over every run with a cost; null when none has one.",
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
