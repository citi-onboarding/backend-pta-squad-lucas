import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  HttpProblem,
  notFoundHandler,
  problemHandler,
} from "../../shared/http/problem.js";
import { createHistoricalLoadRouter } from "./historical-load.router.js";
import type {
  HistoricalLoadReport,
  LoadIssueDetail,
} from "./historical-load.service.js";

const BASE = "/api/v1/historical-load";
const RUN_ID = "22222222-2222-4222-8222-222222222222";
const ISSUE_ID = "44444444-4444-4444-8444-444444444444";
const UNKNOWN_ID = "55555555-5555-4555-8555-555555555555";

const report: HistoricalLoadReport = {
  run: { runId: RUN_ID, recordedAt: new Date("2026-12-09T21:00:00.000Z") },
  files: [
    {
      sourceFile: "titulos.csv",
      readCount: 8_313,
      loadedCount: 8_216,
      correctedCount: 364,
      discardedCount: 43,
      pendingCount: 54,
      correctionsByType: [
        { correctionType: "customer_resolved_by_name", count: 300 },
        { correctionType: "status_reconciled_from_payment_date", count: 64 },
      ],
      issueGroups: [
        {
          problemType: "missing_customer_id",
          outcome: "PENDING",
          count: 1,
          issues: [{ id: ISSUE_ID, rowNumber: 415, key: "894362" }],
        },
        {
          problemType: "legacy_problem",
          outcome: null,
          count: 1,
          issues: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              rowNumber: 3,
              key: null,
            },
          ],
        },
      ],
    },
  ],
};

const detail: LoadIssueDetail = {
  id: ISSUE_ID,
  runId: RUN_ID,
  sourceFile: "titulos.csv",
  rowNumber: 415,
  problemType: "missing_customer_id",
  outcome: "PENDING",
  key: "894362",
  row: { id_titulo: "894362", id_cliente: null, num_pedido: "40718" },
};

const passThrough: RequestHandler = (_incoming, _response, next) => {
  next();
};

const denyingAdminGuard: RequestHandler = (_incoming, _response, next) => {
  next(new HttpProblem(403, "Forbidden", "Administrator role is required."));
};

function createTestApp(
  options: {
    report?: HistoricalLoadReport;
    issue?: LoadIssueDetail | null;
    adminGuard?: RequestHandler;
  } = {},
) {
  const service = {
    readReport: vi.fn(() => Promise.resolve(options.report ?? report)),
    findIssue: vi.fn(() =>
      Promise.resolve(options.issue === undefined ? detail : options.issue),
    ),
  };
  const app = express();
  app.use(
    BASE,
    createHistoricalLoadRouter({
      service,
      adminGuard: options.adminGuard ?? passThrough,
    }),
  );
  app.use(notFoundHandler);
  app.use(problemHandler);
  return { app, service };
}

function expectProblem(response: request.Response, status: number): void {
  expect(response.status).toBe(status);
  expect(response.type).toBe("application/problem+json");
  expect(response.body).toMatchObject({ status });
}

describe("GET /api/v1/historical-load/report", () => {
  it("sends the report of the latest run in the published shape", async () => {
    const { app } = createTestApp();

    const response = await request(app).get(`${BASE}/report`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      run: { runId: RUN_ID, recordedAt: "2026-12-09T21:00:00.000Z" },
      files: [
        {
          sourceFile: "titulos.csv",
          readCount: 8_313,
          loadedCount: 8_216,
          correctedCount: 364,
          discardedCount: 43,
          pendingCount: 54,
          correctionsByType: [
            { correctionType: "customer_resolved_by_name", count: 300 },
            {
              correctionType: "status_reconciled_from_payment_date",
              count: 64,
            },
          ],
          issueGroups: [
            {
              problemType: "missing_customer_id",
              outcome: "PENDING",
              count: 1,
              issues: [{ id: ISSUE_ID, rowNumber: 415, key: "894362" }],
            },
            {
              problemType: "legacy_problem",
              outcome: null,
              count: 1,
              issues: [
                {
                  id: "66666666-6666-4666-8666-666666666666",
                  rowNumber: 3,
                  key: null,
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("No run recorded yet: 200 with an empty run and no files", async () => {
    const { app } = createTestApp({ report: { run: null, files: [] } });

    const response = await request(app).get(`${BASE}/report`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ run: null, files: [] });
  });

  it("answers a safe 500 instead of sending a report that breaks the schema", async () => {
    const broken = {
      ...report,
      files: [
        {
          ...report.files[0],
          readCount: "SENTINEL-NOT-A-COUNT",
        },
      ],
    } as unknown as HistoricalLoadReport;
    const { app } = createTestApp({ report: broken });

    const response = await request(app).get(`${BASE}/report`);

    expectProblem(response, 500);
    expect(response.body).toMatchObject({
      detail: "An unexpected error occurred.",
    });
    expect(response.text).not.toContain("SENTINEL-NOT-A-COUNT");
    expect(response.text).not.toContain("894362");
  });

  it("runs the administrator guard before reading", async () => {
    const { app, service } = createTestApp({ adminGuard: denyingAdminGuard });

    const response = await request(app).get(`${BASE}/report`);

    expectProblem(response, 403);
    expect(service.readReport).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/historical-load/issues/{id}", () => {
  it("Issue detail shows the original row and the reason", async () => {
    const { app, service } = createTestApp();

    const response = await request(app).get(`${BASE}/issues/${ISSUE_ID}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: ISSUE_ID,
      runId: RUN_ID,
      sourceFile: "titulos.csv",
      rowNumber: 415,
      problemType: "missing_customer_id",
      outcome: "PENDING",
      key: "894362",
      row: { id_titulo: "894362", id_cliente: null, num_pedido: "40718" },
    });
    expect(service.findIssue).toHaveBeenCalledWith(ISSUE_ID);
  });

  it("Older issue without original row: outcome, key and row are null", async () => {
    const { app } = createTestApp({
      issue: { ...detail, outcome: null, key: null, row: null },
    });

    const response = await request(app).get(`${BASE}/issues/${ISSUE_ID}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: ISSUE_ID,
      outcome: null,
      key: null,
      row: null,
    });
  });

  it("Unknown issue: 404 Problem Details", async () => {
    const { app, service } = createTestApp({ issue: null });

    const response = await request(app).get(`${BASE}/issues/${UNKNOWN_ID}`);

    expectProblem(response, 404);
    // The issue is missing, not the route.
    expect(service.findIssue).toHaveBeenCalledWith(UNKNOWN_ID);
    expect(response.body).not.toMatchObject({
      detail: expect.stringMatching(/^Route /) as unknown,
    });
  });

  it("Malformed id: 400 Problem Details, without reading", async () => {
    const { app, service } = createTestApp();

    const response = await request(app).get(`${BASE}/issues/abc`);

    expectProblem(response, 400);
    expect(service.findIssue).not.toHaveBeenCalled();
  });

  it("Access is checked before the id: a denied abc gets 403, not 400", async () => {
    const { app, service } = createTestApp({ adminGuard: denyingAdminGuard });

    const response = await request(app).get(`${BASE}/issues/abc`);

    expectProblem(response, 403);
    expect(service.findIssue).not.toHaveBeenCalled();
  });

  it("answers a safe 500 instead of sending an issue that breaks the schema", async () => {
    const { app } = createTestApp({
      issue: {
        ...detail,
        outcome: "SENTINEL-NOT-AN-OUTCOME",
      } as unknown as LoadIssueDetail,
    });

    const response = await request(app).get(`${BASE}/issues/${ISSUE_ID}`);

    expectProblem(response, 500);
    expect(response.body).toMatchObject({
      detail: "An unexpected error occurred.",
    });
    expect(response.text).not.toContain("SENTINEL-NOT-AN-OUTCOME");
    expect(response.text).not.toContain("40718");
  });
});
