import { describe, expect, it } from "vitest";

import {
  historicalLoadReportSchema,
  loadIssueDetailSchema,
} from "./historical-load.schemas.js";

const runId = "4b4b1b91-2074-4995-b1bc-c664e0f1e22f";
const issueId = "0c3f8a2e-6a0d-4a61-9a64-3a7b6c2d9e10";

function reportWith({
  sourceFile = "Clientes - Comercial.xlsx",
  rowNumber = 2,
  groupCount = 1,
  correctionCount = 1,
} = {}) {
  return {
    run: { runId, recordedAt: "2026-12-09T21:05:00.000Z" },
    files: [
      {
        sourceFile,
        readCount: 1,
        loadedCount: 0,
        correctedCount: 0,
        discardedCount: 0,
        pendingCount: 1,
        correctionsByType: [
          {
            correctionType: "customer_resolved_by_name",
            count: correctionCount,
          },
        ],
        issueGroups: [
          {
            problemType: "customer_not_found",
            outcome: "PENDING",
            count: groupCount,
            issues: [{ id: issueId, rowNumber, key: null }],
          },
        ],
      },
    ],
  };
}

function issueWith({
  sourceFile = "Clientes - Comercial.xlsx",
  rowNumber = 2,
} = {}) {
  return {
    id: issueId,
    runId,
    sourceFile,
    rowNumber,
    problemType: "customer_not_found",
    outcome: "PENDING",
    key: null,
    row: null,
  };
}

// The web validates these at its boundary: a group, a correction type and a
// spreadsheet row always count at least one, and every issue names its file.
describe("historical load contract", () => {
  it("accepts a report and an issue at the minimums", () => {
    expect(historicalLoadReportSchema.safeParse(reportWith()).success).toBe(
      true,
    );
    expect(loadIssueDetailSchema.safeParse(issueWith()).success).toBe(true);
  });

  it.each([
    ["a group count of zero", reportWith({ groupCount: 0 })],
    ["a correction count of zero", reportWith({ correctionCount: 0 })],
    ["a listed row number of zero", reportWith({ rowNumber: 0 })],
    ["an empty source file", reportWith({ sourceFile: "" })],
  ])("refuses a report with %s", (_, report) => {
    expect(historicalLoadReportSchema.safeParse(report).success).toBe(false);
  });

  it.each([
    ["a row number of zero", issueWith({ rowNumber: 0 })],
    ["an empty source file", issueWith({ sourceFile: "" })],
  ])("refuses an issue with %s", (_, issue) => {
    expect(loadIssueDetailSchema.safeParse(issue).success).toBe(false);
  });
});
