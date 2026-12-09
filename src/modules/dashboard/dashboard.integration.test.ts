import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  customerData,
  historicalReceivableData,
  receivableData,
  userData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { PrismaDashboardRepository } from "./dashboard.repository.js";
import { createDashboardService } from "./dashboard.service.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

beforeEach(async () => {
  await testDatabase.database.churnRisk.deleteMany();
  await testDatabase.database.historicalReceivable.deleteMany();
  await testDatabase.database.receivable.deleteMany();
  await testDatabase.database.customer.deleteMany();
  await testDatabase.database.user.deleteMany();
});

describe("dashboard PostgreSQL integration (RN-17)", () => {
  it("computes weekly revenue across 2026-10-01 without duplicating overlapping titles and excludes REVERSED rows", async () => {
    const { database } = testDatabase;

    const patricia = await database.user.create({
      data: userData({
        name: "Patrícia Lins",
        role: "SELLER",
        erpSellerName: "Patrícia Lins",
      }),
    });

    const peCustomer = await database.customer.create({
      data: customerData({
        erpId: "C0101",
        name: "Elétrica Recife Ltda.",
        state: "PE",
        erpSellerName: "Patrícia Lins",
        sellerId: patricia.id,
      }),
    });

    const ceCustomer = await database.customer.create({
      data: customerData({
        erpId: "C0102",
        name: "Comercial Fortaleza ME",
        state: "CE",
        erpSellerName: "Juliana Freitas",
        sellerId: null,
      }),
    });

    // Previous week (2026-09-21..2026-09-27): 200_000 valid + 90_000 REVERSED
    await database.historicalReceivable.createMany({
      data: [
        historicalReceivableData({
          titleId: 880_001,
          customerCode: "C0101",
          amountCents: 200_000,
          issuedAt: new Date("2026-09-23T00:00:00.000Z"),
          status: "PAID",
        }),
        historicalReceivableData({
          titleId: 880_002,
          customerCode: "C0101",
          amountCents: 90_000,
          issuedAt: new Date("2026-09-24T00:00:00.000Z"),
          status: "REVERSED",
        }),
        // Crossing week (2026-09-28..2026-10-04):
        // 1) Pure historical on 2026-09-29: 150_000
        historicalReceivableData({
          titleId: 880_003,
          customerCode: "C0101",
          amountCents: 150_000,
          issuedAt: new Date("2026-09-29T00:00:00.000Z"),
          status: "OPEN",
        }),
        // 2) Duplicate title 880_004: 2026-09-30 in spreadsheet vs 2026-10-01 in ERP -> ERP wins
        historicalReceivableData({
          titleId: 880_004,
          customerCode: "C0102",
          amountCents: 999_999,
          issuedAt: new Date("2026-09-30T00:00:00.000Z"),
          status: "PAID",
        }),
        // 3) October row in spreadsheet -> ignored because >= 2026-10-01 uses ERP
        historicalReceivableData({
          titleId: 880_005,
          customerCode: "C0102",
          amountCents: 777_777,
          issuedAt: new Date("2026-10-02T00:00:00.000Z"),
          status: "PAID",
        }),
      ],
    });

    await database.receivable.createMany({
      data: [
        receivableData({
          erpId: 880_004,
          customerId: ceCustomer.id,
          amountCents: 250_000,
          issuedAt: new Date("2026-10-01T00:00:00.000Z"),
          status: "OPEN",
        }),
        receivableData({
          erpId: 880_006,
          customerId: peCustomer.id,
          amountCents: 100_000,
          issuedAt: new Date("2026-10-03T00:00:00.000Z"),
          status: "PAID",
        }),
      ],
    });

    const service = createDashboardService({
      repository: new PrismaDashboardRepository(database),
      now: () => new Date("2026-10-02T14:00:00.000Z"),
    });

    const result = await service.getWeeklyRevenue({ weekStart: "2026-09-28" });

    // Selected week total = 150_000 (880_003) + 250_000 (880_004 ERP) + 100_000 (880_006 ERP) = 500_000
    // Previous week total = 200_000 (880_001) -> changePct = +150%
    expect(result).toEqual({
      weekStart: "2026-09-28",
      weekEnd: "2026-10-04",
      previousWeekStart: "2026-09-21",
      previousWeekEnd: "2026-09-27",
      isCurrentWeek: true,
      totalCents: 500_000,
      previousWeekCents: 200_000,
      changePct: 150,
      bySeller: [
        {
          sellerId: "Juliana Freitas",
          sellerName: "Juliana Freitas",
          revenueCents: 250_000,
          sharePct: 50,
        },
        {
          sellerId: patricia.id,
          sellerName: "Patrícia Lins",
          revenueCents: 250_000,
          sharePct: 50,
        },
      ],
      byState: [
        { state: "CE", revenueCents: 250_000, sharePct: 50 },
        { state: "PE", revenueCents: 250_000, sharePct: 50 },
      ],
    });
  });

  it("computes the consolidated manager summary from receivables, historical receivables, and churn_risks", async () => {
    const { database } = testDatabase;

    const patricia = await database.user.create({
      data: userData({
        name: "Patrícia Lins",
        role: "SELLER",
        erpSellerName: "Patrícia Lins",
      }),
    });

    const customerA = await database.customer.create({
      data: customerData({
        erpId: "C0201",
        name: "Cliente A",
        state: "PE",
        erpSellerName: "Patrícia Lins",
        sellerId: patricia.id,
      }),
    });

    const customerB = await database.customer.create({
      data: customerData({
        erpId: "C0202",
        name: "Cliente B",
        state: "CE",
        erpSellerName: "Juliana Freitas",
        sellerId: null,
      }),
    });

    // Reference date: 2026-11-19 (Thursday of 2026-11-16..2026-11-22)
    await database.receivable.createMany({
      data: [
        // Previous week revenue (paid, not overdue)
        receivableData({
          erpId: 990_001,
          customerId: customerA.id,
          amountCents: 200_000,
          issuedAt: new Date("2026-11-10T00:00:00.000Z"),
          dueDate: new Date("2026-11-12T00:00:00.000Z"),
          paidAt: new Date("2026-11-12T00:00:00.000Z"),
          status: "PAID",
        }),
        // Current week revenue + overdue unpaid (customer A, title 1)
        receivableData({
          erpId: 990_002,
          customerId: customerA.id,
          amountCents: 150_000,
          issuedAt: new Date("2026-11-17T00:00:00.000Z"),
          dueDate: new Date("2026-11-18T00:00:00.000Z"),
          paidAt: null,
          status: "OVERDUE",
        }),
        // Older overdue unpaid (customer A, title 2 -> same distinct customer)
        receivableData({
          erpId: 990_003,
          customerId: customerA.id,
          amountCents: 50_000,
          issuedAt: new Date("2026-10-15T00:00:00.000Z"),
          dueDate: new Date("2026-11-01T00:00:00.000Z"),
          paidAt: null,
          status: "OVERDUE",
        }),
        // Current week revenue + due today (NOT overdue)
        receivableData({
          erpId: 990_004,
          customerId: customerB.id,
          amountCents: 100_000,
          issuedAt: new Date("2026-11-18T00:00:00.000Z"),
          dueDate: new Date("2026-11-19T00:00:00.000Z"),
          paidAt: null,
          status: "OPEN",
        }),
      ],
    });

    await database.churnRisk.createMany({
      data: [
        {
          customerCode: "C0201",
          band: "HIGH",
          probability: 0.88,
          mainReason: "Sem pedido há 45 dias",
          snapshotMonth: "2026-11",
          calculatedAt: new Date("2026-11-18T03:00:00.000Z"),
        },
        {
          customerCode: "C0202",
          band: "MEDIUM",
          probability: 0.55,
          mainReason: "Queda de volume",
          snapshotMonth: "2026-11",
          calculatedAt: new Date("2026-11-18T03:00:00.000Z"),
        },
        {
          customerCode: "C0203",
          band: "LOW",
          probability: 0.12,
          mainReason: "Compra regular",
          snapshotMonth: "2026-11",
          calculatedAt: new Date("2026-11-18T03:00:00.000Z"),
        },
      ],
    });

    const service = createDashboardService({
      repository: new PrismaDashboardRepository(database),
      now: () => new Date("2026-11-19T15:00:00.000Z"),
    });

    const summary = await service.getSummary();

    expect(summary).toEqual({
      revenue: {
        weekStart: "2026-11-16",
        weekEnd: "2026-11-22",
        totalCents: 250_000,
        previousWeekCents: 200_000,
        changePct: 25,
        bySeller: [
          {
            sellerId: patricia.id,
            sellerName: "Patrícia Lins",
            revenueCents: 150_000,
            sharePct: 60,
          },
          {
            sellerId: "Juliana Freitas",
            sellerName: "Juliana Freitas",
            revenueCents: 100_000,
            sharePct: 40,
          },
        ],
      },
      overdue: {
        customerCount: 1,
        totalOverdueCents: 200_000,
      },
      churnRisk: {
        highCount: 1,
        mediumCount: 1,
      },
    });
  });

  it("counts churn risk only for customers known to the portal, like the risk list", async () => {
    const { database } = testDatabase;

    await database.customer.create({
      data: customerData({
        erpId: "C0301",
        name: "Cliente com risco",
        state: "PE",
        erpSellerName: "Patrícia Lins",
        sellerId: null,
      }),
    });

    await database.churnRisk.createMany({
      data: [
        {
          customerCode: "C0301",
          band: "HIGH",
          probability: 0.9,
          mainReason: "Sem pedido há 60 dias",
          snapshotMonth: "2026-11",
          calculatedAt: new Date("2026-11-18T03:00:00.000Z"),
        },
        {
          customerCode: "C0399",
          band: "HIGH",
          probability: 0.8,
          mainReason: "Sem pedido há 70 dias",
          snapshotMonth: "2026-11",
          calculatedAt: new Date("2026-11-18T03:00:00.000Z"),
        },
        {
          customerCode: "C0398",
          band: "MEDIUM",
          probability: 0.5,
          mainReason: "Queda de volume",
          snapshotMonth: "2026-11",
          calculatedAt: new Date("2026-11-18T03:00:00.000Z"),
        },
      ],
    });

    const counts = await new PrismaDashboardRepository(
      database,
    ).countChurnRiskByBand();

    expect(counts).toEqual({ highCount: 1, mediumCount: 0 });
  });
});
