import { z } from "../../shared/http/openapi-zod.js";

export const loadIssueParamsSchema = z.strictObject({ id: z.uuid() });

export const loadIssueOutcomeSchema = z.enum([
  "PENDING",
  "DISCARDED",
  "ERP_PREVAILED",
]);

const countSchema = z.int().nonnegative();

// A group, a correction type and a spreadsheet row always count one or more.
const positiveCountSchema = z.int().positive();

const sourceFileSchema = z.string().min(1);

export const loadRunSchema = z.strictObject({
  runId: z.uuid(),
  recordedAt: z.iso.datetime(),
});

export const correctionCountSchema = z.strictObject({
  correctionType: z.string(),
  count: positiveCountSchema,
});

export const listedLoadIssueSchema = z.strictObject({
  id: z.uuid(),
  rowNumber: positiveCountSchema,
  key: z.string().nullable(),
});

export const loadIssueGroupSchema = z.strictObject({
  problemType: z.string(),
  // Null for issues recorded before the outcome was kept.
  outcome: loadIssueOutcomeSchema.nullable(),
  count: positiveCountSchema,
  issues: z.array(listedLoadIssueSchema),
});

export const loadFileReportSchema = z.strictObject({
  sourceFile: sourceFileSchema,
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
  sourceFile: sourceFileSchema,
  rowNumber: positiveCountSchema,
  problemType: z.string(),
  outcome: loadIssueOutcomeSchema.nullable(),
  key: z.string().nullable(),
  // Original row: column name to text or null. Null for older issues.
  row: z.record(z.string(), z.string().nullable()).nullable(),
});
