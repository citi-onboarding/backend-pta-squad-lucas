import { describe, expect, it } from "vitest";

import type {
  HistoricalLoadRepository,
  LatestLoadRun,
  StoredFileSummary,
  StoredLoadIssue,
} from "./historical-load.repository.js";
import { createHistoricalLoadService } from "./historical-load.service.js";

const CUSTOMERS = "Clientes 2025.xlsx";
const ORDERS = "Pedidos 2025-2026 - Comercial.xlsx";
const RECEIVABLES = "titulos.csv";

const OLDER_RUN = "11111111-1111-4111-8111-111111111111";
const LATEST_RUN = "22222222-2222-4222-8222-222222222222";
const LATEST: LatestLoadRun = {
  runId: LATEST_RUN,
  recordedAt: new Date("2026-12-09T21:00:00.000Z"),
};

function summary(
  overrides: Partial<StoredFileSummary> = {},
): StoredFileSummary {
  return {
    runId: LATEST_RUN,
    sourceFile: RECEIVABLES,
    readCount: 8_313,
    loadedCount: 8_216,
    correctedCount: 364,
    discardedCount: 43,
    pendingCount: 54,
    correctionsByType: {},
    ...overrides,
  };
}

let issueNumber = 0;

function issue(overrides: Partial<StoredLoadIssue> = {}): StoredLoadIssue {
  issueNumber += 1;
  return {
    id: `issue-${String(issueNumber)}`,
    runId: LATEST_RUN,
    sourceFile: RECEIVABLES,
    rowNumber: 415,
    problemType: "missing_customer_id",
    outcome: "PENDING",
    key: "894362",
    row: { id_titulo: "894362", id_cliente: null },
    ...overrides,
  };
}

// Answers what a database would hold: summaries and issues of every run, read
// by run id. The latest run is whatever the store says it is.
function inMemoryRepository(data: {
  latest: LatestLoadRun | null;
  summaries?: StoredFileSummary[];
  issues?: StoredLoadIssue[];
}): HistoricalLoadRepository {
  const summaries = data.summaries ?? [];
  const issues = data.issues ?? [];
  return {
    findLatestRun: () => Promise.resolve(data.latest),
    listFileSummaries: (runId) =>
      Promise.resolve(summaries.filter((item) => item.runId === runId)),
    listIssues: (runId) =>
      Promise.resolve(issues.filter((item) => item.runId === runId)),
    findIssue: (id) =>
      Promise.resolve(issues.find((item) => item.id === id) ?? null),
  };
}

function readReport(data: Parameters<typeof inMemoryRepository>[0]) {
  return createHistoricalLoadService(inMemoryRepository(data)).readReport();
}

describe("Administrators read the report of the latest run", () => {
  it("Report shows the numbers of the latest run", async () => {
    const report = await readReport({
      latest: LATEST,
      summaries: [
        summary({ runId: OLDER_RUN, readCount: 1, loadedCount: 1 }),
        summary({
          correctionsByType: { customer_resolved_by_name: 300 },
        }),
      ],
    });

    expect(report).toEqual({
      run: LATEST,
      files: [
        {
          sourceFile: RECEIVABLES,
          readCount: 8_313,
          loadedCount: 8_216,
          correctedCount: 364,
          discardedCount: 43,
          pendingCount: 54,
          correctionsByType: [
            { correctionType: "customer_resolved_by_name", count: 300 },
          ],
          issueGroups: [],
        },
      ],
    });
  });

  it("orders the files by source file name", async () => {
    const report = await readReport({
      latest: LATEST,
      summaries: [
        summary({ sourceFile: RECEIVABLES }),
        summary({ sourceFile: CUSTOMERS }),
        summary({ sourceFile: ORDERS }),
      ],
    });

    expect(report.files.map(({ sourceFile }) => sourceFile)).toEqual([
      CUSTOMERS,
      ORDERS,
      RECEIVABLES,
    ]);
  });

  it("Corrections by type are listed: count descending, then type", async () => {
    const report = await readReport({
      latest: LATEST,
      summaries: [
        summary({
          sourceFile: ORDERS,
          correctionsByType: {
            reconciled_with_reversal_entry: 12,
            product_resolved_by_description: 12,
            customer_resolved_by_name: 30,
          },
        }),
      ],
    });

    expect(report.files[0]?.correctionsByType).toEqual([
      { correctionType: "customer_resolved_by_name", count: 30 },
      { correctionType: "product_resolved_by_description", count: 12 },
      { correctionType: "reconciled_with_reversal_entry", count: 12 },
    ]);
  });

  it("lists no correction for a file without corrections", async () => {
    const report = await readReport({
      latest: LATEST,
      summaries: [summary({ correctionsByType: {} })],
    });

    expect(report.files[0]?.correctionsByType).toEqual([]);
  });

  it("Issues are grouped by problem type: groups by type, issues by row number", async () => {
    const lateRow = issue({ rowNumber: 900, key: "900001" });
    const earlyRow = issue({ rowNumber: 415, key: "894362" });
    const duplicate = issue({
      rowNumber: 20,
      problemType: "discarded_duplicate_after_cleaning",
      outcome: "DISCARDED",
      key: null,
    });

    const report = await readReport({
      latest: LATEST,
      summaries: [summary()],
      issues: [lateRow, duplicate, earlyRow],
    });

    expect(report.files[0]?.issueGroups).toEqual([
      {
        problemType: "discarded_duplicate_after_cleaning",
        outcome: "DISCARDED",
        count: 1,
        issues: [{ id: duplicate.id, rowNumber: 20, key: null }],
      },
      {
        problemType: "missing_customer_id",
        outcome: "PENDING",
        count: 2,
        issues: [
          { id: earlyRow.id, rowNumber: 415, key: "894362" },
          { id: lateRow.id, rowNumber: 900, key: "900001" },
        ],
      },
    ]);
  });

  it("orders the groups of one problem type by outcome, pending first", async () => {
    const discarded = issue({ rowNumber: 11, outcome: "DISCARDED" });
    const prevailed = issue({ rowNumber: 12, outcome: "ERP_PREVAILED" });
    const older = issue({ rowNumber: 13, outcome: null });
    const pending = issue({ rowNumber: 10, outcome: "PENDING" });

    const report = await readReport({
      latest: LATEST,
      summaries: [summary()],
      issues: [older, prevailed, discarded, pending],
    });

    const groups = report.files[0]?.issueGroups ?? [];
    expect(
      groups.map(({ problemType, outcome, count }) => ({
        problemType,
        outcome,
        count,
      })),
    ).toEqual([
      { problemType: "missing_customer_id", outcome: "PENDING", count: 1 },
      { problemType: "missing_customer_id", outcome: "DISCARDED", count: 1 },
      {
        problemType: "missing_customer_id",
        outcome: "ERP_PREVAILED",
        count: 1,
      },
      { problemType: "missing_customer_id", outcome: null, count: 1 },
    ]);
  });

  it("groups the issues of each file under that file only", async () => {
    const receivable = issue({ sourceFile: RECEIVABLES, rowNumber: 5 });
    const order = issue({
      sourceFile: ORDERS,
      rowNumber: 7,
      problemType: "missing_product_code",
    });

    const report = await readReport({
      latest: LATEST,
      summaries: [
        summary({ sourceFile: ORDERS }),
        summary({ sourceFile: RECEIVABLES }),
      ],
      issues: [receivable, order],
    });

    expect(report.files).toMatchObject([
      {
        sourceFile: ORDERS,
        issueGroups: [
          {
            problemType: "missing_product_code",
            issues: [{ id: order.id }],
          },
        ],
      },
      {
        sourceFile: RECEIVABLES,
        issueGroups: [
          {
            problemType: "missing_customer_id",
            issues: [{ id: receivable.id }],
          },
        ],
      },
    ]);
  });

  it("ERP divergences appear as a problem type", async () => {
    const divergence = issue({
      sourceFile: CUSTOMERS,
      rowNumber: 12,
      problemType: "erp_override_credit_limit",
      outcome: "ERP_PREVAILED",
      key: "C0012",
    });

    const report = await readReport({
      latest: LATEST,
      summaries: [summary({ sourceFile: CUSTOMERS })],
      issues: [divergence],
    });

    expect(report.files[0]?.issueGroups).toEqual([
      {
        problemType: "erp_override_credit_limit",
        outcome: "ERP_PREVAILED",
        count: 1,
        issues: [{ id: divergence.id, rowNumber: 12, key: "C0012" }],
      },
    ]);
  });

  it("Issues no longer found are hidden", async () => {
    const current = issue({ rowNumber: 415 });
    const older = issue({ runId: OLDER_RUN, rowNumber: 416, key: "OLD-KEY" });

    const report = await readReport({
      latest: LATEST,
      summaries: [summary(), summary({ runId: OLDER_RUN })],
      issues: [current, older],
    });

    expect(report.files).toHaveLength(1);
    expect(report.files[0]?.issueGroups).toEqual([
      {
        problemType: "missing_customer_id",
        outcome: "PENDING",
        count: 1,
        issues: [{ id: current.id, rowNumber: 415, key: "894362" }],
      },
    ]);
    expect(JSON.stringify(report)).not.toContain("OLD-KEY");
  });

  it("does not show the issues of a file without a summary in that run", async () => {
    const orphan = issue({ sourceFile: "orphan.csv", key: "ORPHAN-KEY" });

    const report = await readReport({
      latest: LATEST,
      summaries: [summary()],
      issues: [orphan],
    });

    expect(report.files.map(({ sourceFile }) => sourceFile)).toEqual([
      RECEIVABLES,
    ]);
    expect(report.files[0]?.issueGroups).toEqual([]);
    expect(JSON.stringify(report)).not.toContain("ORPHAN-KEY");
  });

  it("No run recorded yet: an empty run and no files", async () => {
    const report = await readReport({ latest: null });

    expect(report).toEqual({ run: null, files: [] });
  });
});

describe("Administrators read one issue with its original row", () => {
  it("Issue detail shows the original row and the reason", async () => {
    const stored = issue({
      rowNumber: 415,
      row: { id_titulo: "894362", id_cliente: null, num_pedido: "40718" },
    });
    const service = createHistoricalLoadService(
      inMemoryRepository({ latest: LATEST, issues: [stored] }),
    );

    expect(await service.findIssue(stored.id)).toEqual({
      id: stored.id,
      runId: LATEST_RUN,
      sourceFile: RECEIVABLES,
      rowNumber: 415,
      problemType: "missing_customer_id",
      outcome: "PENDING",
      key: "894362",
      row: { id_titulo: "894362", id_cliente: null, num_pedido: "40718" },
    });
  });

  it("Older issue without original row: outcome and row are empty", async () => {
    const stored = issue({ runId: OLDER_RUN, outcome: null, row: null });
    const service = createHistoricalLoadService(
      inMemoryRepository({ latest: LATEST, issues: [stored] }),
    );

    expect(await service.findIssue(stored.id)).toMatchObject({
      id: stored.id,
      runId: OLDER_RUN,
      outcome: null,
      row: null,
    });
  });

  it("Unknown issue: nothing is found", async () => {
    const service = createHistoricalLoadService(
      inMemoryRepository({ latest: LATEST, issues: [issue()] }),
    );

    expect(
      await service.findIssue("33333333-3333-4333-8333-333333333333"),
    ).toBeNull();
  });
});
