import express from "express";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  customerData,
  historicalItemData,
  historicalReceivableData,
  orderData,
  productData,
  receivableData,
  userData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { notFoundHandler, problemHandler } from "../../shared/http/problem.js";
import { PrismaDashboardRepository } from "./dashboard.repository.js";
import { createDashboardRouter } from "./dashboard.router.js";
import { createDashboardService } from "./dashboard.service.js";

const path = "/api/v1/dashboard/monthly-revenue";
let testDatabase: TestDatabase | undefined;
let app: Express;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  const { database } = testDatabase;
  const seller = await database.user.create({
    data: userData({ name: "Ana Lima", role: "SELLER" }),
  });
  const linked = await database.customer.create({
    data: customerData({ sellerId: seller.id }),
  });
  const named = await database.customer.create({
    data: customerData({ erpSellerName: "Bia Dias" }),
  });
  const unassigned = await database.customer.create({ data: customerData() });
  const cable = await database.product.create({
    data: productData({ category: "Cabos" }),
  });
  const conduit = await database.product.create({
    data: productData({ category: "Eletrodutos" }),
  });

  await database.historicalReceivable.createMany({
    data: [
      historicalReceivableData({
        customerCode: linked.erpId,
        orderNumber: 101,
        amountCents: 10_000,
        issuedAt: new Date("2026-09-02"),
      }),
      historicalReceivableData({
        customerCode: named.erpId,
        orderNumber: 102,
        amountCents: 20_000,
        issuedAt: new Date("2026-09-30"),
      }),
      historicalReceivableData({
        customerCode: unassigned.erpId,
        orderNumber: 103,
        amountCents: 30_000,
        issuedAt: new Date("2026-09-18"),
      }),
      historicalReceivableData({
        titleId: 188_010,
        customerCode: linked.erpId,
        orderNumber: 201,
        amountCents: 999_999,
        issuedAt: new Date("2026-09-30"),
      }),
      historicalReceivableData({
        customerCode: linked.erpId,
        status: "REVERSED",
        amountCents: 80_000,
        issuedAt: new Date("2026-09-14"),
      }),
      historicalReceivableData({
        customerCode: linked.erpId,
        amountCents: 70_000,
        issuedAt: new Date("2026-10-04"),
      }),
    ],
  });
  await database.historicalOrderItem.createMany({
    data: [
      historicalItemData({
        customerCode: linked.erpId,
        orderNumber: 101,
        productCode: cable.erpId,
        totalCents: 6_000,
        date: new Date("2026-09-02"),
      }),
      historicalItemData({
        customerCode: named.erpId,
        orderNumber: 102,
        productCode: conduit.erpId,
        totalCents: 8_000,
        date: new Date("2026-09-30"),
      }),
      historicalItemData({
        customerCode: unassigned.erpId,
        orderNumber: 103,
        productCode: "UNKNOWN",
        totalCents: 3_000,
        date: new Date("2026-09-18"),
      }),
      historicalItemData({
        customerCode: linked.erpId,
        orderNumber: 105,
        productCode: cable.erpId,
        status: "CANCELLED",
        totalCents: 2_000,
        date: new Date("2026-09-28"),
      }),
      historicalItemData({
        customerCode: linked.erpId,
        orderNumber: 106,
        productCode: cable.erpId,
        totalCents: 5_000,
        date: new Date("2026-10-04"),
      }),
    ],
  });
  await database.receivable.createMany({
    data: [
      receivableData({
        erpId: 188_010,
        customerId: linked.id,
        erpOrderNumber: 201,
        installment: "1/2",
        amountCents: 10_000,
        issuedAt: new Date("2026-10-01"),
      }),
      receivableData({
        customerId: linked.id,
        erpOrderNumber: 201,
        installment: "2/2",
        amountCents: 10_000,
        issuedAt: new Date("2026-10-31"),
      }),
      receivableData({
        customerId: named.id,
        erpOrderNumber: 202,
        amountCents: 5_000,
        issuedAt: new Date("2026-10-04"),
      }),
      receivableData({
        customerId: unassigned.id,
        erpOrderNumber: 301,
        amountCents: 12_000,
        issuedAt: new Date("2026-11-15"),
      }),
    ],
  });
  await database.order.create({
    data: orderData({
      customerId: linked.id,
      erpOrderNumber: 201,
      status: "SENT_TO_ERP" as const,
      createdAt: new Date("2026-11-01T02:30:00Z"),
      totalCents: 17_500,
      items: {
        create: [
          {
            productId: cable.id,
            quantity: 1,
            unitPriceCents: 17_500,
            subtotalCents: 17_500,
          },
        ],
      },
    }),
  });
  await database.order.create({
    data: orderData({
      customerId: named.id,
      createdAt: new Date("2026-10-05T15:00:00Z"),
      items: {
        create: [
          {
            productId: conduit.id,
            quantity: 1,
            unitPriceCents: 10_500,
            subtotalCents: 10_500,
          },
        ],
      },
    }),
  });

  const service = createDashboardService({
    repository: new PrismaDashboardRepository(database),
    now: () => new Date("2026-11-19T15:00:00Z"),
  });
  app = express();
  app.use(
    "/api/v1/dashboard",
    createDashboardRouter({
      service,
      accessGuard: (_request, _response, next) => {
        next();
      },
      managerGuard: (_request, _response, next) => {
        next();
      },
    }),
  );
  app.use(notFoundHandler);
  app.use(problemHandler);
});

afterAll(async () => {
  await testDatabase?.stop();
});

describe("monthly revenue PostgreSQL integration", () => {
  it("applies ERP precedence across September and October and reconciles seller amounts", async () => {
    const series = await request(app).get(path);
    expect(series.status).toBe(200);
    expect(series.body.months.slice(-3)).toEqual([
      { month: "2026-09", totalCents: 60_000 },
      { month: "2026-10", totalCents: 25_000 },
      { month: "2026-11", totalCents: 12_000 },
    ]);

    const september = await request(app).get(`${path}/2026-09`);
    expect(september.status).toBe(200);
    expect(september.body).toMatchObject({
      month: "2026-09",
      totalCents: 60_000,
      bySeller: [
        { sellerId: null, sellerName: "Sem carteira", revenueCents: 30_000 },
        { sellerName: "Bia Dias", revenueCents: 20_000 },
        { sellerName: "Ana Lima", revenueCents: 10_000 },
      ],
    });
  });

  it("groups invoiced historical items and exposes a missing catalog match", async () => {
    const response = await request(app).get(`${path}/2026-09`);
    expect(response.status).toBe(200);
    expect(response.body.categoryBreakdown).toEqual({
      source: "HISTORICAL_ORDER_ITEMS",
      coverage: "PARTIAL",
      items: expect.arrayContaining([
        { category: "Eletrodutos", amountCents: 8_000 },
        { category: "Cabos", amountCents: 6_000 },
        { category: null, amountCents: 3_000 },
      ]),
    });
    expect(response.body.categoryBreakdown.items).toHaveLength(3);
  });

  it("counts the confirmed portal line once in its Recife month and exposes missing item coverage", async () => {
    const response = await request(app).get(`${path}/2026-10`);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      month: "2026-10",
      totalCents: 25_000,
      bySeller: [
        { sellerName: "Ana Lima", revenueCents: 20_000 },
        { sellerName: "Bia Dias", revenueCents: 5_000 },
      ],
      categoryBreakdown: {
        source: "PORTAL_ORDER_ITEMS",
        coverage: "PARTIAL",
        items: [{ category: "Cabos", amountCents: 17_500 }],
      },
    });
  });

  it("returns revenue when no eligible order item is available", async () => {
    const response = await request(app).get(`${path}/2026-11`);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      totalCents: 12_000,
      categoryBreakdown: {
        source: "PORTAL_ORDER_ITEMS",
        coverage: "UNAVAILABLE",
        items: [],
      },
    });
  });
});
