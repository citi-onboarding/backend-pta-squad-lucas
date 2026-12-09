import express from "express";
import type { RequestHandler } from "express";
import { pinoHttp } from "pino-http";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  HttpProblem,
  notFoundHandler,
  problemHandler,
} from "../../shared/http/problem.js";
import { createLogger } from "../../shared/logging/logger.js";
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

// ---- registration ----

const CUSTOMER_ID = "4f9d5c1e-2b7a-4c3e-9a51-0d6f1e2a3b4c";

function body(overrides: Record<string, unknown> = {}) {
  return {
    number: "CF-2025-019",
    customerId: CUSTOMER_ID,
    startDate: "2025-12-10",
    endDate: "2026-12-09",
    noticeDays: 15,
    autoRenew: false,
    hasAmendment: false,
    paymentTerms: "Boleto em 28 dias",
    minVolumeCents: 3_500_000,
    ...overrides,
  };
}

function registrationApp(
  create: () => Promise<unknown>,
  guard: RequestHandler = allowEveryone,
) {
  const logLines: string[] = [];
  const service = {
    list: vi.fn(),
    create: vi.fn(create),
  } as unknown as ContractsService & { create: ReturnType<typeof vi.fn> };
  const app = express();
  app.use(
    pinoHttp({
      logger: createLogger(
        { LOG_LEVEL: "debug" },
        {
          write(line: string) {
            logLines.push(line);
          },
        },
      ),
    }),
  );
  app.use(express.json());
  app.use(
    "/api/v1/contracts",
    createContractsRouter({ service, managerGuard: guard }),
  );
  app.use(notFoundHandler);
  app.use(problemHandler);
  return { app, service, logLines };
}

function post(app: express.Express, payload: unknown) {
  return request(app)
    .post("/api/v1/contracts")
    .send(payload as object);
}

describe("POST /api/v1/contracts", () => {
  it("answers 201 with the saved contract as a list entry", async () => {
    const { app, service } = registrationApp(() => Promise.resolve(item()));

    const response = await post(app, body({ number: "  CF-2025-019 " }));

    expect(response.status).toBe(201);
    expect(response.body).toEqual(item());
    expect(service.create).toHaveBeenCalledWith(body());
  });

  it.each([
    ["an extra field", body({ file: "contract.pdf" })],
    ["a missing field", { ...body(), paymentTerms: undefined }],
    ["a blank number", body({ number: "   " })],
    ["a number longer than 40 characters", body({ number: "N".repeat(41) })],
    ["a customer id that is not a UUID", body({ customerId: "C0093" })],
    ["an impossible date", body({ endDate: "2027-02-30" })],
    ["a date with a time", body({ startDate: "2025-12-10T00:00:00Z" })],
    [
      "an end before the start",
      body({ startDate: "2026-03-01", endDate: "2026-02-28" }),
    ],
    ["negative notice days", body({ noticeDays: -1 })],
    ["more than 365 notice days", body({ noticeDays: 366 })],
    ["fractional notice days", body({ noticeDays: 1.5 })],
    ["a negative amount", body({ minVolumeCents: -1 })],
    ["a fractional amount", body({ minVolumeCents: 10.5 })],
    ["an amount beyond 2147483647", body({ minVolumeCents: 2_147_483_648 })],
    ["blank payment terms", body({ paymentTerms: " " })],
    [
      "payment terms over 500 characters",
      body({ paymentTerms: "x".repeat(501) }),
    ],
    ["a boolean as text", body({ autoRenew: "false" })],
    ["a body that is not an object", ["CF-2025-019"]],
  ])(
    "answers 400 for %s and never calls the service",
    async (_case, payload) => {
      const { app, service } = registrationApp(() => Promise.resolve(item()));

      const response = await post(app, payload);

      expect(response.status).toBe(400);
      expect(response.type).toBe("application/problem+json");
      expect(service.create).not.toHaveBeenCalled();
    },
  );

  it("accepts an end on the start day", async () => {
    const { app } = registrationApp(() => Promise.resolve(item()));

    const response = await post(
      app,
      body({ startDate: "2026-12-09", endDate: "2026-12-09" }),
    );

    expect(response.status).toBe(201);
  });

  it("answers 400 for a body that is not JSON", async () => {
    const { app, service } = registrationApp(() => Promise.resolve(item()));

    const response = await request(app)
      .post("/api/v1/contracts")
      .set("Content-Type", "application/json")
      .send("{not json");

    expect(response.status).toBe(400);
    expect(service.create).not.toHaveBeenCalled();
  });

  it.each([
    [404, "Not Found", "Customer not found."],
    [409, "Conflict", "A contract with this number already exists."],
  ])("passes on the service's %i", async (status, title, detail) => {
    const { app } = registrationApp(() =>
      Promise.reject(new HttpProblem(status, title, detail)),
    );

    const response = await post(app, body());

    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ status, detail });
  });

  it("answers 500 without leaking when the saved entry breaks the contract", async () => {
    const { app } = registrationApp(() =>
      Promise.resolve(item({ status: { kind: "LEAKED-KIND" } as never })),
    );

    const response = await post(app, body());

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain("LEAKED-KIND");
  });

  it("runs the guard before the body is validated", async () => {
    const forbid: RequestHandler = (_request, _response, next) => {
      next(new HttpProblem(403, "Forbidden", "Manager role is required."));
    };
    const { app, service } = registrationApp(
      () => Promise.resolve(item()),
      forbid,
    );

    const response = await post(app, body({ noticeDays: "invalid" }));

    expect(response.status).toBe(403);
    expect(service.create).not.toHaveBeenCalled();
  });

  it("writes no value of the body to the logs", async () => {
    const outcomes = [
      () => Promise.resolve(item()),
      () =>
        Promise.reject(
          new HttpProblem(404, "Not Found", "Customer not found."),
        ),
      () =>
        Promise.reject(
          new HttpProblem(
            409,
            "Conflict",
            "A contract with this number already exists.",
          ),
        ),
    ];
    const lines: string[] = [];
    for (const outcome of outcomes) {
      const { app, logLines } = registrationApp(outcome);
      await post(app, body({ number: "SECRET-NUMBER-1" }));
      await post(app, body({ number: "SECRET-NUMBER-1", extra: "x" }));
      lines.push(...logLines);
    }

    const everything = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const value of [
      "SECRET-NUMBER-1",
      CUSTOMER_ID,
      "2025-12-10",
      "2026-12-09",
      "Boleto",
      "3500000",
    ]) {
      expect(everything).not.toContain(value);
    }
  });
});
