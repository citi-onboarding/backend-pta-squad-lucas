import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { createTestEnvironment } from "../../tests/support/test-environment.js";
import { createSessionToken } from "../modules/authentication/session-token.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createLogger } from "../shared/logging/logger.js";
import { createApp } from "./create-app.js";
import { createDefaultErpSyncService } from "./erp-sync-runtime.js";

const environment = createTestEnvironment();

function createDatabaseForRole(role: Role | null) {
  return {
    $queryRaw: vi.fn().mockResolvedValue(
      role
        ? [
            {
              id: "user-1",
              name: "Test User",
              email: "user@distrilux.com.br",
              role,
              erpSellerName: null,
            },
          ]
        : [],
    ),
    receivable: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    historicalReceivable: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    historicalOrderItem: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    product: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    customer: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  } as unknown as Database;
}

function createTestApp(role: Role | null) {
  const database = createDatabaseForRole(role);
  const erpSyncService = createDefaultErpSyncService({
    database,
    environment,
    logger: createLogger(environment),
  });
  return createApp({
    database,
    environment,
    erpSyncService,
    now: () => new Date("2026-11-19T15:00:00.000Z"),
  });
}

describe("createApp /api/v1/dashboard/weekly-revenue role access", () => {
  it("answers 401 without credentials", async () => {
    const response = await request(createTestApp(null)).get(
      "/api/v1/dashboard/weekly-revenue",
    );
    expect(response.status).toBe(401);
  });

  it.each(["SELLER", "ADMIN"] as const)(
    "answers 403 for %s role",
    async (role) => {
      const token = createSessionToken();
      const response = await request(createTestApp(role))
        .get("/api/v1/dashboard/weekly-revenue")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
    },
  );

  it.each(["MANAGER", "FINANCE"] as const)(
    "answers 200 for %s role",
    async (role) => {
      const token = createSessionToken();
      const response = await request(createTestApp(role))
        .get("/api/v1/dashboard/weekly-revenue")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        weekStart: "2026-11-16",
        weekEnd: "2026-11-22",
        previousWeekStart: "2026-11-09",
        previousWeekEnd: "2026-11-15",
        isCurrentWeek: true,
        totalCents: 0,
        previousWeekCents: 0,
        changePct: null,
        bySeller: [],
        byState: [],
      });
    },
  );
});

describe("createApp monthly revenue", () => {
  const monthlyPath = "/api/v1/dashboard/monthly-revenue";

  it.each([
    { role: null, status: 401 },
    { role: "SELLER", status: 403 },
    { role: "ADMIN", status: 403 },
    { role: "MANAGER", status: 200 },
    { role: "FINANCE", status: 200 },
  ] as const)(
    "enforces $status on both monthly routes for $role",
    async ({ role, status }) => {
      const app = createTestApp(role);
      const read = (path: string) => {
        const response = request(app).get(path);
        if (role)
          response.set("Authorization", `Bearer ${createSessionToken()}`);
        return response;
      };
      const [series, detail] = await Promise.all([
        read(monthlyPath),
        read(`${monthlyPath}/2026-09`),
      ]);

      expect([series.status, detail.status]).toEqual([status, status]);
      if (status === 200) {
        expect(series.body.months).toContainEqual({
          month: "2025-01",
          totalCents: 0,
        });
        expect(detail.body).toEqual({
          month: "2026-09",
          totalCents: 0,
          previousYearTotalCents: 0,
          changePct: null,
          bySeller: [],
          categoryBreakdown: {
            source: "HISTORICAL_ORDER_ITEMS",
            coverage: "UNAVAILABLE",
            items: [],
          },
        });
      } else {
        for (const response of [series, detail])
          expect(response.type).toBe("application/problem+json");
      }
    },
  );

  it.each(["2026-13", "2024-12", "2026-12", "2026-9"])(
    "rejects invalid or out-of-range month %s",
    async (month) => {
      const response = await request(createTestApp("MANAGER"))
        .get(`${monthlyPath}/${month}`)
        .set("Authorization", `Bearer ${createSessionToken()}`);

      expect(response.status).toBe(400);
      expect(response.type).toBe("application/problem+json");
    },
  );
});

describe("createApp /api/v1/dashboard/summary role access", () => {
  it("answers 401 without credentials", async () => {
    const response = await request(createTestApp(null)).get(
      "/api/v1/dashboard/summary",
    );
    expect(response.status).toBe(401);
  });

  it.each(["FINANCE", "SELLER", "ADMIN"] as const)(
    "answers 403 for %s role",
    async (role) => {
      const token = createSessionToken();
      const response = await request(createTestApp(role))
        .get("/api/v1/dashboard/summary")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
    },
  );

  it("answers 200 for MANAGER role with revenue, overdue, and churnRisk sections", async () => {
    const token = createSessionToken();
    const response = await request(createTestApp("MANAGER"))
      .get("/api/v1/dashboard/summary")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      revenue: {
        weekStart: "2026-11-16",
        weekEnd: "2026-11-22",
        totalCents: 0,
        previousWeekCents: 0,
        changePct: null,
        bySeller: [],
      },
      overdue: {
        customerCount: 0,
        totalOverdueCents: 0,
      },
      churnRisk: {
        highCount: 0,
        mediumCount: 0,
      },
    });
  });
});
