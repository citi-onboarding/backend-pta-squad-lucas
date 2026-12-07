import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { notFoundHandler, problemHandler } from "../../shared/http/problem.js";
import { createContractsRouter } from "./contracts.router.js";
import type {
  ContractListItem,
  ContractsService,
} from "./contracts.service.js";

function item(overrides: Partial<ContractListItem> = {}): ContractListItem {
  return {
    id: "id-1",
    number: "CF-2025-019",
    customer: { code: "C0093", name: "Construções Ipojuca S.A." },
    endDate: "2026-12-09",
    noticeDays: 15,
    noticeDeadline: "2026-11-24",
    autoRenew: false,
    hasAmendment: false,
    status: { kind: "NOTIFY_BY" },
    daysUntilDeadline: 2,
    ...overrides,
  };
}

// The service is the boundary of this module's HTTP layer, so it is the double.
// Access control is covered by the app integration tests; the router is
// exercised here with a guard that lets every request through.
const allowEveryone: RequestHandler = (_request, _response, next) => {
  next();
};

function createTestApp(list: unknown) {
  const service = {
    list: vi.fn(() => Promise.resolve(list)),
  } as unknown as ContractsService;
  const app = express();
  app.use(
    "/api/v1/contracts",
    createContractsRouter({ service, managerGuard: allowEveryone }),
  );
  app.use(notFoundHandler);
  app.use(problemHandler);
  return app;
}

describe("GET /api/v1/contracts", () => {
  it("answers 200 with the entries in the order the service gives", async () => {
    const entries = [item(), item({ id: "id-2", number: "CF-2026-002" })];

    const response = await request(createTestApp(entries)).get(
      "/api/v1/contracts",
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual(entries);
  });

  it("answers 200 with an empty list", async () => {
    const response = await request(createTestApp([])).get("/api/v1/contracts");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it("answers 500 without leaking when an entry breaks the contract", async () => {
    const broken = [item({ status: { kind: "LEAKED-KIND" } as never })];

    const response = await request(createTestApp(broken)).get(
      "/api/v1/contracts",
    );

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain("LEAKED-KIND");
  });
});
