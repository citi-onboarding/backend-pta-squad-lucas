import type { LoadIssueOutcome } from "../../shared/database/generated/enums.js";
import type {
  HistoricalLoadRepository,
  LatestLoadRun,
  StoredFileSummary,
  StoredLoadIssue,
} from "./historical-load.repository.js";

export interface CorrectionCount {
  correctionType: string;
  count: number;
}

export interface IssueGroup {
  problemType: string;
  outcome: LoadIssueOutcome | null;
  count: number;
  // Ordered by row number.
  issues: { id: string; rowNumber: number; key: string | null }[];
}

export interface FileReport {
  sourceFile: string;
  readCount: number;
  loadedCount: number;
  correctedCount: number;
  discardedCount: number;
  pendingCount: number;
  // Count descending, then type.
  correctionsByType: CorrectionCount[];
  // Problem type, then outcome.
  issueGroups: IssueGroup[];
}

export interface HistoricalLoadReport {
  run: LatestLoadRun | null;
  // Ordered by source file name.
  files: FileReport[];
}

export type LoadIssueDetail = StoredLoadIssue;

export interface HistoricalLoadService {
  readReport(): Promise<HistoricalLoadReport>;
  // Null when no issue has that id.
  findIssue(id: string): Promise<LoadIssueDetail | null>;
}

// What needs action comes first; issues recorded without an outcome come last.
const OUTCOME_ORDER: readonly (LoadIssueOutcome | null)[] = [
  "PENDING",
  "DISCARDED",
  "ERP_PREVAILED",
  null,
];

function compareText(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function orderCorrections(
  correctionsByType: StoredFileSummary["correctionsByType"],
): CorrectionCount[] {
  return Object.entries(correctionsByType)
    .map(([correctionType, count]) => ({ correctionType, count }))
    .sort(
      (left, right) =>
        right.count - left.count ||
        compareText(left.correctionType, right.correctionType),
    );
}

function groupIssues(issues: StoredLoadIssue[]): IssueGroup[] {
  const groups = new Map<string, IssueGroup>();
  for (const issue of issues) {
    const groupKey = JSON.stringify([issue.problemType, issue.outcome]);
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = {
        problemType: issue.problemType,
        outcome: issue.outcome,
        count: 0,
        issues: [],
      };
      groups.set(groupKey, group);
    }
    group.count += 1;
    group.issues.push({
      id: issue.id,
      rowNumber: issue.rowNumber,
      key: issue.key,
    });
  }
  const ordered = [...groups.values()].sort(
    (left, right) =>
      compareText(left.problemType, right.problemType) ||
      OUTCOME_ORDER.indexOf(left.outcome) -
        OUTCOME_ORDER.indexOf(right.outcome),
  );
  for (const group of ordered) {
    group.issues.sort((left, right) => left.rowNumber - right.rowNumber);
  }
  return ordered;
}

export function createHistoricalLoadService(
  repository: HistoricalLoadRepository,
): HistoricalLoadService {
  return {
    async readReport() {
      const run = await repository.findLatestRun();
      if (run === null) {
        return { run: null, files: [] };
      }
      const [summaries, issues] = await Promise.all([
        repository.listFileSummaries(run.runId),
        repository.listIssues(run.runId),
      ]);
      // Issues of a file without a summary in this run are not shown.
      const files = [...summaries]
        .sort((left, right) => compareText(left.sourceFile, right.sourceFile))
        .map((summary) => ({
          sourceFile: summary.sourceFile,
          readCount: summary.readCount,
          loadedCount: summary.loadedCount,
          correctedCount: summary.correctedCount,
          discardedCount: summary.discardedCount,
          pendingCount: summary.pendingCount,
          correctionsByType: orderCorrections(summary.correctionsByType),
          issueGroups: groupIssues(
            issues.filter((issue) => issue.sourceFile === summary.sourceFile),
          ),
        }));
      return { run, files };
    },

    findIssue: (id) => repository.findIssue(id),
  };
}
