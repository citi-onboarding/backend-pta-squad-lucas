import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  HttpProblem,
  notFoundHandler,
  problemHandler,
} from "../../shared/http/problem.js";
import { createDashboardRouter } from "./dashboard.router.js";
import type {
  DashboardService,
  DashboardSummaryResponse,
  WeeklyRevenueResponse,
} from "./dashboard.service.js";

function sampleResponse(): WeeklyRevenueResponse {
  return {
    weekStart: "2026-11-16",
    weekEnd: "2026-11-22",
    previousWeekStart: "2026-11-09",
    previousWeekEnd: "2026-11-15",
    isCurrentWeek: true,
    totalCents: 38_561_400,
    previousWeekCents: 51_621_700,
    changePct: -25.3,
    bySeller: [
      {
        sellerId: "seller-patricia",
        sellerName: "Patrícia Lins",
        revenueCents: 9_991_400,
        sharePct: 25.91,
      },
    ],
    byState: [
      {
        state: "PE",
        revenueCents: 16_779_600,
        sharePct: 43.51,
      },
    ],
  };
}

const allowAccess: RequestHandler = (_request, _response, next) => {
  next();
};

const denyForbidden: RequestHandler = (_request, _response, next) => {
  next(
    new HttpProblem(
      403,
      "Forbidden",
      "Your role does not allow this operation.",
    ),
  );
};

function sampleSummaryResponse() {
  return {
    revenue: {
      weekStart: "2026-11-16",
      weekEnd: "2026-11-22",
      totalCents: 38_561_400,
      previousWeekCents: 51_621_700,
      changePct: -25.3,
      bySeller: [
        {
          sellerId: "seller-patricia",
          sellerName: "Patrícia Lins",
          revenueCents: 9_991_400,
          sharePct: 25.91,
        },
      ],
    },
    overdue: {
      customerCount: 9,
      totalOverdueCents: 7_023_300,
    },
    churnRisk: {
      highCount: 3,
      mediumCount: 4,
    },
  };
}

function createTestApp(options: {
  guard?: RequestHandler;
  managerGuard?: RequestHandler;
  payload?: unknown;
  summaryPayload?: unknown;
  onQuery?: (filter: { weekStart?: string }) => void;
}) {
  const service: DashboardService = {
    getMonthlyRevenue: vi
      .fn()
      .mockRejectedValue(new Error("Unexpected monthly revenue request")),
    getMonthlyRevenueDetail: vi
      .fn()
      .mockRejectedValue(new Error("Unexpected monthly detail request")),
    getWeeklyRevenue: vi.fn((filter) => {
      options.onQuery?.(filter);
      return Promise.resolve(
        (options.payload ?? sampleResponse()) as WeeklyRevenueResponse,
      );
    }),
    getSummary: vi.fn(() =>
      Promise.resolve(
        (options.summaryPayload ??
          sampleSummaryResponse()) as DashboardSummaryResponse,
      ),
    ),
  };

  const app = express();
  app.use(
    "/api/v1/dashboard",
    createDashboardRouter({
      accessGuard: options.guard ?? allowAccess,
      managerGuard: options.managerGuard ?? allowAccess,
      service,
    }),
  );
  app.use(notFoundHandler);
  app.use(problemHandler);
  return { app, service };
}

describe("GET /api/v1/dashboard/weekly-revenue router", () => {
  it("answers 200 with payload and forwards optional weekStart", async () => {
    let receivedFilter: { weekStart?: string } | undefined;
    const { app } = createTestApp({
      onQuery: (filter) => {
        receivedFilter = filter;
      },
    });

    const response = await request(app).get(
      "/api/v1/dashboard/weekly-revenue?weekStart=2026-09-28",
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual(sampleResponse());
    expect(receivedFilter).toEqual({ weekStart: "2026-09-28" });
  });

  it("enforces the injected accessGuard before calling the service", async () => {
    const { app, service } = createTestApp({ guard: denyForbidden });

    const response = await request(app).get("/api/v1/dashboard/weekly-revenue");

    expect(response.status).toBe(403);
    expect(service.getWeeklyRevenue).not.toHaveBeenCalled();
  });

  it("answers 400 Problem Details when weekStart is not a valid calendar date or unknown query param is passed", async () => {
    const { app, service } = createTestApp({});

    const invalidDate = await request(app).get(
      "/api/v1/dashboard/weekly-revenue?weekStart=not-a-date",
    );
    const impossibleDate = await request(app).get(
      "/api/v1/dashboard/weekly-revenue?weekStart=2026-02-30",
    );
    const extraParam = await request(app).get(
      "/api/v1/dashboard/weekly-revenue?unknown=1",
    );

    expect(invalidDate.status).toBe(400);
    expect(impossibleDate.status).toBe(400);
    expect(extraParam.status).toBe(400);
    expect(service.getWeeklyRevenue).not.toHaveBeenCalled();
  });

  it("answers 500 without leaking when serialized output violates schema", async () => {
    const { app } = createTestApp({
      payload: { invalid: "SECRET_INTERNAL_DASHBOARD" },
    });

    const response = await request(app).get("/api/v1/dashboard/weekly-revenue");

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain(
      "SECRET_INTERNAL_DASHBOARD",
    );
  });
});

describe("GET /api/v1/dashboard/summary router", () => {
  it("answers 200 with consolidated manager summary payload", async () => {
    const { app, service } = createTestApp({ managerGuard: allowAccess });

    const response = await request(app).get("/api/v1/dashboard/summary");

    expect(response.status).toBe(200);
    expect(response.body).toEqual(sampleSummaryResponse());
    expect(service.getSummary).toHaveBeenCalledTimes(1);
  });

  it("enforces managerGuard independently of accessGuard before calling getSummary", async () => {
    const { app, service } = createTestApp({
      guard: allowAccess,
      managerGuard: denyForbidden,
    });

    const response = await request(app).get("/api/v1/dashboard/summary");

    expect(response.status).toBe(403);
    expect(service.getSummary).not.toHaveBeenCalled();
  });

  it("answers 500 without leaking when summary output violates schema", async () => {
    const { app } = createTestApp({
      managerGuard: allowAccess,
      summaryPayload: { leaked: "SECRET_INTERNAL_SUMMARY" },
    });

    const response = await request(app).get("/api/v1/dashboard/summary");

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain(
      "SECRET_INTERNAL_SUMMARY",
    );
  });
});
