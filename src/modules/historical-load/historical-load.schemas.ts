import { z } from "../../shared/http/openapi-zod.js";

export const loadIssueParamsSchema = z.strictObject({ id: z.uuid() });

export const loadIssueOutcomeSchema = z.enum([
  "PENDING",
  "DISCARDED",
  "ERP_PREVAILED",
]);

const countSchema = z.int().nonnegative();

export const loadRunSchema = z.strictObject({
  runId: z.uuid(),
  recordedAt: z.iso.datetime(),
});

export const correctionCountSchema = z.strictObject({
  correctionType: z.string(),
  count: countSchema,
});

export const listedLoadIssueSchema = z.strictObject({
  id: z.uuid(),
  rowNumber: z.int(),
  key: z.string().nullable(),
});

export const loadIssueGroupSchema = z.strictObject({
  problemType: z.string(),
  // Null for issues recorded before the outcome was kept.
  outcome: loadIssueOutcomeSchema.nullable(),
  count: countSchema,
  issues: z.array(listedLoadIssueSchema),
});

export const loadFileReportSchema = z.strictObject({
  sourceFile: z.string(),
  readCount: countSchema,
  loadedCount: countSchema,
  correctedCount: countSchema,
  discardedCount: countSchema,
  pendingCount: countSchema,
  correctionsByType: z.array(correctionCountSchema),
  issueGroups: z.array(loadIssueGroupSchema),
});

export const historicalLoadReportSchema = z.strictObject({
  // Null when no run has recorded a summary.
  run: loadRunSchema.nullable(),
  files: z.array(loadFileReportSchema),
});

export const loadIssueDetailSchema = z.strictObject({
  id: z.uuid(),
  runId: z.uuid(),
  sourceFile: z.string(),
  rowNumber: z.int(),
  problemType: z.string(),
  outcome: loadIssueOutcomeSchema.nullable(),
  key: z.string().nullable(),
  // Original row: column name to text or null. Null for older issues.
  row: z.record(z.string(), z.string().nullable()).nullable(),
});
