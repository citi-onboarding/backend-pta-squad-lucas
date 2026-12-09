import { format } from "date-fns";
import { describe, expect, it } from "vitest";

import {
  createDashboardService,
  getWeekBounds,
  type DashboardRepository,
} from "./dashboard.service.js";
import type {
  ErpReceivableRecord,
  HistoricalReceivableRecord,
  IssuedCustomerSummary,
} from "./issued-receivables.js";

function utcDay(isoDay: string): Date {
  return new Date(`${isoDay}T00:00:00.000Z`);
}

function storedDayKey(stored: Date): string {
  const y = String(stored.getUTCFullYear()).padStart(4, "0");
  const m = String(stored.getUTCMonth() + 1).padStart(2, "0");
  const d = String(stored.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function createInMemoryRepository(fixture: {
  erp?: ErpReceivableRecord[];
  historical?: HistoricalReceivableRecord[];
  customers?: IssuedCustomerSummary[];
  unpaid?: { customerId: string; amountCents: number; dueDate: Date }[];
  churnRisk?: { highCount: number; mediumCount: number };
}): DashboardRepository {
  const erpRows = fixture.erp ?? [];
  const historicalRows = fixture.historical ?? [];
  const unpaidRows = fixture.unpaid ?? [];
  const churnRisk = fixture.churnRisk ?? { highCount: 0, mediumCount: 0 };
  const customers = new Map(
    (fixture.customers ?? []).map((entry) => [entry.erpId, entry]),
  );
  for (const row of erpRows) {
    customers.set(row.customer.erpId, row.customer);
  }

  return {
    listErpReceivablesInPeriod(fromDay: Date, toDay: Date) {
      const fromKey = format(fromDay, "yyyy-MM-dd");
      const toKey = format(toDay, "yyyy-MM-dd");
      return Promise.resolve(
        erpRows.filter((row) => {
          const key = storedDayKey(row.issuedAt);
          return key >= fromKey && key <= toKey;
        }),
      );
    },
    listHistoricalReceivablesInPeriod(fromDay: Date, toDay: Date) {
      const fromKey = format(fromDay, "yyyy-MM-dd");
      const toKey = format(toDay, "yyyy-MM-dd");
      return Promise.resolve(
        historicalRows.filter((row) => {
          const key = storedDayKey(row.issuedAt);
          return key >= fromKey && key <= toKey && row.status !== "REVERSED";
        }),
      );
    },
    findExistingErpTitleIds(titleIds: number[]) {
      const set = new Set(titleIds);
      return Promise.resolve(
        new Set(erpRows.filter((r) => set.has(r.erpId)).map((r) => r.erpId)),
      );
    },
    findCustomersByErpIds(erpIds: string[]) {
      const map = new Map<string, IssuedCustomerSummary>();
      for (const id of erpIds) {
        const customer = customers.get(id);
        if (customer) map.set(id, customer);
      }
      return Promise.resolve(map);
    },
    listUnpaidReceivables() {
      return Promise.resolve(unpaidRows);
    },
    countChurnRiskByBand() {
      return Promise.resolve(churnRisk);
    },
  };
}

describe("getWeekBounds", () => {
  it("computes Monday through Sunday in a single isolated helper", () => {
    const wednesday = new Date(2026, 10, 18);
    const sunday = new Date(2026, 10, 22);
    const monday = new Date(2026, 10, 16);

    for (const day of [monday, wednesday, sunday]) {
      const bounds = getWeekBounds(day);
      expect(format(bounds.weekStart, "yyyy-MM-dd")).toBe("2026-11-16");
      expect(format(bounds.weekEnd, "yyyy-MM-dd")).toBe("2026-11-22");
    }
  });
});

describe("createDashboardService", () => {
  const patriciaPe: IssuedCustomerSummary = {
    erpId: "C0001",
    state: "PE",
    erpSellerName: "Patrícia Lins",
    seller: { id: "seller-patricia", name: "Patrícia Lins" },
  };
  const julianaCe: IssuedCustomerSummary = {
    erpId: "C0002",
    state: "CE",
    erpSellerName: "Juliana Freitas",
    seller: { id: "seller-juliana", name: "Juliana Freitas" },
  };
  const unassignedPe: IssuedCustomerSummary = {
    erpId: "C0003",
    state: "PE",
    erpSellerName: null,
    seller: null,
  };

  it("uses America/Recife calendar day when weekStart is omitted and computes changePct, bySeller, and byState", async () => {
    // 2026-11-23T01:30:00Z is 2026-11-22 22:30 in America/Recife (Sunday of 2026-11-16..2026-11-22)
    const service = createDashboardService({
      now: () => new Date("2026-11-23T01:30:00.000Z"),
      repository: createInMemoryRepository({
        erp: [
          // Previous week (2026-11-09..2026-11-15): 500_000 cents
          {
            erpId: 9001,
            amountCents: 500_000,
            issuedAt: utcDay("2026-11-10"),
            customer: patriciaPe,
          },
          // Current week (2026-11-16..2026-11-22): 400_000 cents (-20%)
          {
            erpId: 9002,
            amountCents: 250_000,
            issuedAt: utcDay("2026-11-16"),
            customer: patriciaPe,
          },
          {
            erpId: 9003,
            amountCents: 100_000,
            issuedAt: utcDay("2026-11-19"),
            customer: julianaCe,
          },
          {
            erpId: 9004,
            amountCents: 50_000,
            issuedAt: utcDay("2026-11-22"),
            customer: unassignedPe,
          },
        ],
      }),
    });

    const result = await service.getWeeklyRevenue({});

    expect(result).toEqual({
      weekStart: "2026-11-16",
      weekEnd: "2026-11-22",
      previousWeekStart: "2026-11-09",
      previousWeekEnd: "2026-11-15",
      isCurrentWeek: true,
      totalCents: 400_000,
      previousWeekCents: 500_000,
      changePct: -20,
      bySeller: [
        {
          sellerId: "seller-patricia",
          sellerName: "Patrícia Lins",
          revenueCents: 250_000,
          sharePct: 62.5,
        },
        {
          sellerId: "seller-juliana",
          sellerName: "Juliana Freitas",
          revenueCents: 100_000,
          sharePct: 25,
        },
        {
          sellerId: null,
          sellerName: "Sem carteira",
          revenueCents: 50_000,
          sharePct: 12.5,
        },
      ],
      byState: [
        {
          state: "PE",
          revenueCents: 300_000,
          sharePct: 75,
        },
        {
          state: "CE",
          revenueCents: 100_000,
          sharePct: 25,
        },
      ],
    });
  });

  it("normalizes an explicit weekStart date to its Monday-Sunday week and returns null changePct when previousWeekCents is zero", async () => {
    const service = createDashboardService({
      now: () => new Date("2026-11-19T15:00:00.000Z"),
      repository: createInMemoryRepository({
        customers: [patriciaPe],
        historical: [
          {
            titleId: 8100,
            customerCode: "C0001",
            amountCents: 120_000,
            issuedAt: utcDay("2026-09-29"),
            status: "PAID",
          },
        ],
        erp: [
          {
            erpId: 9100,
            amountCents: 180_000,
            issuedAt: utcDay("2026-10-02"),
            customer: patriciaPe,
          },
        ],
      }),
    });

    // Passing Thursday 2026-10-01 resolves to Monday 2026-09-28 .. Sunday 2026-10-04
    const result = await service.getWeeklyRevenue({ weekStart: "2026-10-01" });

    expect(result.weekStart).toBe("2026-09-28");
    expect(result.weekEnd).toBe("2026-10-04");
    expect(result.previousWeekStart).toBe("2026-09-21");
    expect(result.previousWeekEnd).toBe("2026-09-27");
    expect(result.isCurrentWeek).toBe(false);
    expect(result.totalCents).toBe(300_000);
    expect(result.previousWeekCents).toBe(0);
    expect(result.changePct).toBeNull();
  });

  it("summarizes current-week revenue, distinct overdue customers and cents in America/Recife, and churn risk counts", async () => {
    // 2026-11-23T01:30:00Z is 2026-11-22 22:30 in America/Recife
    const service = createDashboardService({
      now: () => new Date("2026-11-23T01:30:00.000Z"),
      repository: createInMemoryRepository({
        erp: [
          {
            erpId: 9201,
            amountCents: 500_000,
            issuedAt: utcDay("2026-11-10"),
            customer: patriciaPe,
          },
          {
            erpId: 9202,
            amountCents: 300_000,
            issuedAt: utcDay("2026-11-18"),
            customer: patriciaPe,
          },
          {
            erpId: 9203,
            amountCents: 100_000,
            issuedAt: utcDay("2026-11-20"),
            customer: julianaCe,
          },
        ],
        unpaid: [
          // Strictly before 2026-11-22 -> overdue (customer A, two titles)
          {
            customerId: "cust-a",
            amountCents: 120_000,
            dueDate: utcDay("2026-11-15"),
          },
          {
            customerId: "cust-a",
            amountCents: 80_000,
            dueDate: utcDay("2026-11-21"),
          },
          // Strictly before 2026-11-22 -> overdue (customer B)
          {
            customerId: "cust-b",
            amountCents: 50_000,
            dueDate: utcDay("2026-11-10"),
          },
          // Due on today (2026-11-22 in Recife) -> NOT overdue yet
          {
            customerId: "cust-c",
            amountCents: 999_000,
            dueDate: utcDay("2026-11-22"),
          },
          // Due in future -> NOT overdue
          {
            customerId: "cust-d",
            amountCents: 444_000,
            dueDate: utcDay("2026-11-25"),
          },
        ],
        churnRisk: { highCount: 3, mediumCount: 4 },
      }),
    });

    const summary = await service.getSummary();

    expect(summary).toEqual({
      revenue: {
        weekStart: "2026-11-16",
        weekEnd: "2026-11-22",
        totalCents: 400_000,
        previousWeekCents: 500_000,
        changePct: -20,
        bySeller: [
          {
            sellerId: "seller-patricia",
            sellerName: "Patrícia Lins",
            revenueCents: 300_000,
            sharePct: 75,
          },
          {
            sellerId: "seller-juliana",
            sellerName: "Juliana Freitas",
            revenueCents: 100_000,
            sharePct: 25,
          },
        ],
      },
      overdue: {
        customerCount: 2,
        totalOverdueCents: 250_000,
      },
      churnRisk: {
        highCount: 3,
        mediumCount: 4,
      },
    });
  });

  it("returns zeroed summary and null changePct when there is no revenue, overdue, or churn risk data", async () => {
    const service = createDashboardService({
      now: () => new Date("2026-11-19T15:00:00.000Z"),
      repository: createInMemoryRepository({}),
    });

    const summary = await service.getSummary();

    expect(summary).toEqual({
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
