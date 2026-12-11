import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  loadFileSummaryData,
  loadIssueData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import { createHistoricalLoadRepository } from "./historical-load.repository.js";

const OLDER_RUN = "11111111-1111-4111-8111-111111111111";
const LATEST_RUN = "22222222-2222-4222-8222-222222222222";
const OLDER_AT = new Date("2026-12-08T21:00:00.000Z");
const LATEST_AT = new Date("2026-12-09T21:00:00.000Z");
const RECEIVABLES = "titulos.csv";
const ORDERS = "Pedidos 2025-2026 - Comercial.xlsx";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

beforeEach(async () => {
  await testDatabase.database.loadIssue.deleteMany();
  await testDatabase.database.loadFileSummary.deleteMany();
});

function repository() {
  return createHistoricalLoadRepository(testDatabase.database);
}

async function recordSummaries(
  ...summaries: Partial<Prisma.LoadFileSummaryCreateManyInput>[]
): Promise<void> {
  await testDatabase.database.loadFileSummary.createMany({
    data: summaries.map((overrides) =>
      loadFileSummaryData({
        runId: LATEST_RUN,
        sourceFile: RECEIVABLES,
        createdAt: LATEST_AT,
        ...overrides,
      }),
    ),
  });
}

async function recordIssue(
  overrides: Partial<Prisma.LoadIssueUncheckedCreateInput> = {},
) {
  return testDatabase.database.loadIssue.create({
    data: loadIssueData({
      runId: LATEST_RUN,
      sourceFile: RECEIVABLES,
      rowNumber: 415,
      problemType: "missing_customer_id",
      rawValue: "894362",
      outcome: "PENDING" as const,
      rowPayload: { id_titulo: "894362", id_cliente: null },
      ...overrides,
    }),
  });
}

describe("the latest run", () => {
  it("No run recorded yet: there is no latest run", async () => {
    expect(await repository().findLatestRun()).toBeNull();
  });

  it("is the run whose summaries were recorded last, with that time", async () => {
    // The newer run has the smaller id, so the time decides.
    await recordSummaries(
      { runId: LATEST_RUN, createdAt: OLDER_AT },
      { runId: OLDER_RUN, createdAt: LATEST_AT },
    );

    expect(await repository().findLatestRun()).toEqual({
      runId: OLDER_RUN,
      recordedAt: LATEST_AT,
    });
  });

  it("breaks a tie of recording time by run id, descending", async () => {
    await recordSummaries(
      { runId: OLDER_RUN, createdAt: LATEST_AT },
      { runId: LATEST_RUN, createdAt: LATEST_AT },
    );

    expect(await repository().findLatestRun()).toEqual({
      runId: LATEST_RUN,
      recordedAt: LATEST_AT,
    });
  });
});

describe("the summaries of a run", () => {
  it("reads the counts and corrections by type of that run only", async () => {
    await recordSummaries(
      { runId: OLDER_RUN, createdAt: OLDER_AT, readCount: 1 },
      {
        runId: LATEST_RUN,
        sourceFile: ORDERS,
        readCount: 15_359,
        loadedCount: 15_329,
        correctedCount: 777,
        discardedCount: 30,
        pendingCount: 0,
        correctionsByType: {
          customer_resolved_by_name: 428,
          product_resolved_by_description: 361,
        },
      },
      {
        runId: LATEST_RUN,
        sourceFile: RECEIVABLES,
        readCount: 8_313,
        loadedCount: 8_216,
        correctedCount: 364,
        discardedCount: 43,
        pendingCount: 54,
      },
    );

    const summaries = await repository().listFileSummaries(LATEST_RUN);

    expect(
      [...summaries].sort((a, b) => a.sourceFile.localeCompare(b.sourceFile)),
    ).toEqual([
      {
        runId: LATEST_RUN,
        sourceFile: ORDERS,
        readCount: 15_359,
        loadedCount: 15_329,
        correctedCount: 777,
        discardedCount: 30,
        pendingCount: 0,
        correctionsByType: {
          customer_resolved_by_name: 428,
          product_resolved_by_description: 361,
        },
      },
      {
        runId: LATEST_RUN,
        sourceFile: RECEIVABLES,
        readCount: 8_313,
        loadedCount: 8_216,
        correctedCount: 364,
        discardedCount: 43,
        pendingCount: 54,
        correctionsByType: {},
      },
    ]);
  });
});

describe("the issues of a run", () => {
  it("reads the issues of that run with outcome, key and row", async () => {
    const current = await recordIssue();
    await recordIssue({
      runId: OLDER_RUN,
      rowNumber: 416,
      rawValue: "OLD-KEY",
    });

    expect(await repository().listIssues(LATEST_RUN)).toEqual([
      {
        id: current.id,
        runId: LATEST_RUN,
        sourceFile: RECEIVABLES,
        rowNumber: 415,
        problemType: "missing_customer_id",
        outcome: "PENDING",
        key: "894362",
        row: { id_titulo: "894362", id_cliente: null },
      },
    ]);
  });
});

describe("one issue", () => {
  it("Issue detail shows the original row and the reason", async () => {
    const stored = await recordIssue({
      rowPayload: {
        id_titulo: "894362",
        id_cliente: null,
        num_pedido: "40718",
      },
    });

    expect(await repository().findIssue(stored.id)).toEqual({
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

  it("returns the columns of the original row in the spreadsheet order", async () => {
    const columns = ["id_titulo", "id_cliente", "num_pedido", "valor"];
    const stored = await recordIssue({
      rowPayload: {
        id_titulo: "894362",
        id_cliente: null,
        num_pedido: "40718",
        valor: "7017,28",
      },
    });

    const found = await repository().findIssue(stored.id);
    expect(Object.keys(found?.row ?? {})).toEqual(columns);
  });

  it("Older issue without original row: outcome and row are null", async () => {
    const stored = await testDatabase.database.loadIssue.create({
      data: loadIssueData({
        runId: OLDER_RUN,
        sourceFile: RECEIVABLES,
        rowNumber: 7,
        problemType: "missing_customer_id",
        rawValue: "LEGACY",
        resolution: '{"outcome": "pending"}',
      }),
    });

    expect(await repository().findIssue(stored.id)).toEqual({
      id: stored.id,
      runId: OLDER_RUN,
      sourceFile: RECEIVABLES,
      rowNumber: 7,
      problemType: "missing_customer_id",
      outcome: null,
      key: "LEGACY",
      row: null,
    });
  });

  it("Unknown issue: nothing is found", async () => {
    await recordIssue();

    expect(
      await repository().findIssue("33333333-3333-4333-8333-333333333333"),
    ).toBeNull();
  });
});
