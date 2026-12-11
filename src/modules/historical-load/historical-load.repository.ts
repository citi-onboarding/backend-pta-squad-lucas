import type { Database } from "../../shared/database/create-database.js";
import type { LoadIssueOutcome } from "../../shared/database/generated/enums.js";

// The run whose summaries were recorded last.
export interface LatestLoadRun {
  runId: string;
  // When its summaries were recorded.
  recordedAt: Date;
}

// What the load printed for one source file in one run.
export interface StoredFileSummary {
  runId: string;
  sourceFile: string;
  readCount: number;
  loadedCount: number;
  correctedCount: number;
  discardedCount: number;
  pendingCount: number;
  // Correction type to number of loaded rows that carry it.
  correctionsByType: Record<string, number>;
}

export interface StoredLoadIssue {
  id: string;
  runId: string;
  sourceFile: string;
  rowNumber: number;
  problemType: string;
  // Null for issues recorded before S3-10.
  outcome: LoadIssueOutcome | null;
  // The row key the load recorded (`raw_value`).
  key: string | null;
  // Original row: column name to text or null. Null for issues recorded before S3-10.
  row: Record<string, string | null> | null;
}

export interface HistoricalLoadRepository {
  // Greatest recording time, ties broken by run id descending; null without summaries.
  findLatestRun(): Promise<LatestLoadRun | null>;
  listFileSummaries(runId: string): Promise<StoredFileSummary[]>;
  listIssues(runId: string): Promise<StoredLoadIssue[]>;
  findIssue(id: string): Promise<StoredLoadIssue | null>;
}

const issueSelect = {
  id: true,
  runId: true,
  sourceFile: true,
  rowNumber: true,
  problemType: true,
  outcome: true,
  rawValue: true,
  rowPayload: true,
} as const;

interface IssueRecord {
  id: string;
  runId: string;
  sourceFile: string;
  rowNumber: number;
  problemType: string;
  outcome: LoadIssueOutcome | null;
  rawValue: string | null;
  rowPayload: unknown;
}

// The load writes the row as a JSON object of text or null; the response
// schema rejects anything else before it is sent.
function toStoredIssue(record: IssueRecord): StoredLoadIssue {
  return {
    id: record.id,
    runId: record.runId,
    sourceFile: record.sourceFile,
    rowNumber: record.rowNumber,
    problemType: record.problemType,
    outcome: record.outcome,
    key: record.rawValue,
    row: (record.rowPayload ?? null) as StoredLoadIssue["row"],
  };
}

export function createHistoricalLoadRepository(
  database: Database,
): HistoricalLoadRepository {
  return {
    async findLatestRun() {
      const latest = await database.loadFileSummary.findFirst({
        orderBy: [{ createdAt: "desc" }, { runId: "desc" }],
        select: { runId: true, createdAt: true },
      });
      return latest === null
        ? null
        : { runId: latest.runId, recordedAt: latest.createdAt };
    },

    async listFileSummaries(runId) {
      const summaries = await database.loadFileSummary.findMany({
        where: { runId },
        select: {
          runId: true,
          sourceFile: true,
          readCount: true,
          loadedCount: true,
          correctedCount: true,
          discardedCount: true,
          pendingCount: true,
          correctionsByType: true,
        },
      });
      return summaries.map((summary) => ({
        ...summary,
        correctionsByType:
          summary.correctionsByType as StoredFileSummary["correctionsByType"],
      }));
    },

    async listIssues(runId) {
      const issues = await database.loadIssue.findMany({
        where: { runId },
        select: issueSelect,
      });
      return issues.map(toStoredIssue);
    },

    async findIssue(id) {
      const issue = await database.loadIssue.findUnique({
        where: { id },
        select: issueSelect,
      });
      return issue === null ? null : toStoredIssue(issue);
    },
  };
}
