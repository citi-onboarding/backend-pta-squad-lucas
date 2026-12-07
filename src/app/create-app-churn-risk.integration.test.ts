import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  customerData,
  historicalItemData,
  historicalReceivableData,
  orderData,
  receivableData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import {
  createSessionToken,
  digestSessionToken,
} from "../modules/authentication/session-token.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createLogger } from "../shared/logging/logger.js";
import { createApp } from "./create-app.js";
import { createDefaultErpSyncService } from "./erp-sync-runtime.js";

const list = "/api/v1/churn-risk";
const reason = "Comprou menos nos últimos 3 meses.";
const calculatedAt = new Date("2026-11-23T06:00:00.000Z");
const now = new Date("2026-11-26T14:00:00.000Z");
let activeClock = now;
let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;

async function createUser(role: Role) {
  const { database } = testDatabase;
  const user = await database.user.create({ data: userData({ role }) });
  const token = createSessionToken();
  await database.session.create({
    data: {
      userId: user.id,
      tokenDigest: digestSessionToken(token),
      lastUsedAt: new Date(),
    },
  });
  return { id: user.id, name: user.name, authorization: `Bearer ${token}` };
}

type Reader = Awaited<ReturnType<typeof createUser>>;

async function createRisk(
  customerCode: string,
  sellerId: string,
  segment: string,
  band: "HIGH" | "MEDIUM" | "LOW",
  probability: number,
) {
  const { database } = testDatabase;
  const customer = await database.customer.create({
    data: customerData({ erpId: customerCode, sellerId, segment }),
  });
  await database.churnRisk.create({
    data: {
      customerCode,
      band,
      probability,
      mainReason: reason,
      calculatedAt,
      snapshotMonth: "2026-11",
    },
  });
  return customer;
}

function readList(reader: Reader, filters: Record<string, string> = {}) {
  return request(app)
    .get(list)
    .query(filters)
    .set("Authorization", reader.authorization);
}

function contactPath(customerCode: string) {
  return `${list}/${customerCode}/contacted`;
}

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  const { database, databaseUrl } = testDatabase;
  const environment = createTestEnvironment({ DATABASE_URL: databaseUrl });
  app = createApp({
    database,
    environment,
    erpSyncService: createDefaultErpSyncService({
      database,
      environment,
      logger: createLogger(environment),
    }),
    now: () => activeClock,
  });
});

afterAll(async () => {
  await testDatabase?.stop();
});

describe("churn risk with PostgreSQL", () => {
  it("ranks the eligible customers and keeps filter options scoped to the reader", async () => {
    const manager = await createUser("MANAGER");
    const finance = await createUser("FINANCE");
    const seller = await createUser("SELLER");
    const other = await createUser("SELLER");
    await createRisk("RANK-1", seller.id, "Retail", "HIGH", 0.79);
    await createRisk("RANK-2", other.id, "Wholesale", "HIGH", 0.91);
    await createRisk("RANK-3", seller.id, "Wholesale", "MEDIUM", 0.35);
    const lowRisk = await createRisk(
      "RANK-4",
      seller.id,
      "Retail",
      "LOW",
      0.08,
    );
    const filters = { sellerId: seller.id, segment: "Wholesale" };

    const full = await readList(manager);
    expect(full.status).toBe(200);
    expect(full.body.items).toMatchObject([
      { customerCode: "RANK-2", band: "HIGH", probability: 0.91 },
      { customerCode: "RANK-1", band: "HIGH", probability: 0.79 },
      { customerCode: "RANK-3", band: "MEDIUM", probability: 0.35 },
    ]);
    expect(full.body.items).toHaveLength(3);
    expect(full.body.calculatedAt).toBe(calculatedAt.toISOString());
    expect(full.body.items[0].lastPurchaseDate).toBeNull();

    const bySeller = await readList(finance, { sellerId: seller.id });
    expect(bySeller.status).toBe(200);
    expect(bySeller.body.items).toMatchObject([
      { customerCode: "RANK-1" },
      { customerCode: "RANK-3" },
    ]);
    const bySegment = await readList(finance, { segment: "Wholesale" });
    expect(bySegment.status).toBe(200);
    expect(bySegment.body.items).toMatchObject([
      { customerCode: "RANK-2" },
      { customerCode: "RANK-3" },
    ]);
    const filtered = await readList(finance, filters);
    expect(filtered.status).toBe(200);
    expect(filtered.body.items).toMatchObject([{ customerCode: "RANK-3" }]);
    expect(filtered.body.items).toHaveLength(1);
    expect(filtered.body.sellers).toEqual(full.body.sellers);
    expect(filtered.body.segments).toEqual(full.body.segments);

    const ownList = await readList(seller);
    expect(ownList.status).toBe(200);
    expect(ownList.body.items).toMatchObject([
      { customerCode: "RANK-1", band: "HIGH" },
      { customerCode: "RANK-3", band: "MEDIUM" },
    ]);
    expect(ownList.body.items).toHaveLength(2);
    expect(ownList.body.sellers).toEqual([
      { id: seller.id, name: seller.name },
    ]);
    const outside = await readList(seller, { sellerId: other.id });
    expect(outside.status).toBe(200);
    expect(outside.body.items).toEqual([]);

    const contact = await request(app)
      .post(contactPath("RANK-3"))
      .set("Authorization", seller.authorization);
    expect(contact.status).toBe(200);
    expect(contact.body.recordedBy.id).toBe(seller.id);
    expect(
      (
        await request(app)
          .delete(contactPath("RANK-3"))
          .set("Authorization", seller.authorization)
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .post(contactPath("RANK-3"))
          .set("Authorization", other.authorization)
      ).status,
    ).toBe(404);

    const card = await request(app)
      .get(`/api/v1/customers/${lowRisk.id}`)
      .set("Authorization", seller.authorization);
    expect(card.status).toBe(200);
    expect(card.body.risk).toEqual({
      band: "LOW",
      mainReason: reason,
      calculatedAt: calculatedAt.toISOString(),
    });
  });

  it("returns a customer card with null risk when the calculation has not run", async () => {
    const seller = await createUser("SELLER");
    const customer = await testDatabase.database.customer.create({
      data: customerData({ sellerId: seller.id }),
    });
    const card = await request(app)
      .get(`/api/v1/customers/${customer.id}`)
      .set("Authorization", seller.authorization);

    expect(card.status).toBe(200);
    expect(card.body.risk).toBeNull();
  });

  it("uses eligible orders for latest purchase and applies the RN-17 cutoff and deduplication to 12-month revenue", async () => {
    const { database } = testDatabase;
    const seller = await createUser("SELLER");
    const customer = await createRisk(
      "MONEY-1",
      seller.id,
      "Retail",
      "HIGH",
      0.71,
    );
    await database.historicalOrderItem.createMany({
      data: [
        historicalItemData({
          customerCode: customer.erpId,
          orderNumber: 9091,
          date: new Date("2026-09-01"),
        }),
        historicalItemData({
          customerCode: customer.erpId,
          orderNumber: 9092,
          date: new Date("2026-09-22"),
          status: "CANCELLED" as const,
        }),
      ],
    });
    await database.order.createMany({
      data: [
        orderData({
          customerId: customer.id,
          status: "SENT_TO_ERP" as const,
          erpOrderNumber: 9091,
          createdAt: new Date("2026-08-24"),
        }),
        orderData({
          customerId: customer.id,
          createdAt: new Date("2026-11-10"),
        }),
      ],
    });
    await database.historicalReceivable.createMany({
      data: [
        historicalReceivableData({
          titleId: 78201,
          customerCode: customer.erpId,
          issuedAt: new Date("2026-09-25"),
          amountCents: 30_000,
        }),
        historicalReceivableData({
          titleId: 78202,
          customerCode: customer.erpId,
          issuedAt: new Date("2026-09-30"),
          amountCents: 100_000,
        }),
        historicalReceivableData({
          titleId: 78203,
          customerCode: customer.erpId,
          issuedAt: new Date("2026-09-29"),
          amountCents: 50_000,
          status: "REVERSED" as const,
        }),
        historicalReceivableData({
          titleId: 78204,
          customerCode: customer.erpId,
          issuedAt: new Date("2025-11-26"),
          amountCents: 200_000,
        }),
      ],
    });
    await database.receivable.create({
      data: receivableData({
        erpId: 78202,
        customerId: customer.id,
        issuedAt: new Date("2026-10-01"),
        amountCents: 40_000,
      }),
    });

    const response = await readList(seller);
    expect(response.status).toBe(200);
    expect(response.body.items).toMatchObject([
      {
        customerId: customer.id,
        customerCode: customer.erpId,
        lastPurchaseDate: "2026-08-24",
        revenue12mCents: 70_000,
        mainReason: reason,
        calculatedAt: calculatedAt.toISOString(),
        contact: null,
      },
    ]);
  });

  it("registers the authenticated recorder once per cycle and only undoes the active contact", async () => {
    const { database } = testDatabase;
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const outsider = await createUser("SELLER");
    const customer = await createRisk(
      "CONTACT-1",
      seller.id,
      "Retail",
      "HIGH",
      0.95,
    );
    const path = contactPath(customer.erpId);
    const post = (reader: Reader) =>
      request(app).post(path).set("Authorization", reader.authorization);
    const undo = (reader: Reader) =>
      request(app).delete(path).set("Authorization", reader.authorization);
    const expectedContact = {
      contactedAt: now.toISOString(),
      recordedBy: { id: manager.id, name: manager.name },
    };

    expect((await post(outsider)).status).toBe(404);
    const saved = await post(manager);
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual(expectedContact);
    expect((await undo(outsider)).status).toBe(404);
    expect((await post(seller)).body).toEqual(expectedContact);
    expect((await readList(seller)).body.items).toMatchObject([
      { contact: expectedContact },
    ]);

    const nextCycle = new Date("2026-11-30T06:00:00.000Z");
    await database.churnRisk.update({
      where: { customerCode: customer.erpId },
      data: { calculatedAt: nextCycle },
    });
    activeClock = new Date("2026-12-01T14:00:00.000Z");
    try {
      expect((await readList(seller)).body.items).toMatchObject([
        { contact: null },
      ]);
      const newContact = await post(seller);
      expect(newContact.body).toEqual({
        contactedAt: activeClock.toISOString(),
        recordedBy: { id: seller.id, name: seller.name },
      });
      expect((await undo(seller)).status).toBe(204);
      expect((await readList(seller)).body.items).toMatchObject([
        { contact: null },
      ]);
      const contacts = await database.$queryRaw<{ contactedAt: Date }[]>`
        SELECT contacted_at AS "contactedAt" FROM churn_contacts
        WHERE customer_id = ${customer.id}
      `;
      expect(contacts).toEqual([{ contactedAt: now }]);
    } finally {
      activeClock = now;
    }
  });

  it("reads purchase and portal orders for one risk customer within the reader's access", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const other = await createUser("SELLER");
    const finance = await createUser("FINANCE");
    const customer = await createRisk(
      "DETAIL-1",
      seller.id,
      "Retail",
      "MEDIUM",
      0.45,
    );
    const otherCustomer = await createRisk(
      "DETAIL-2",
      other.id,
      "Retail",
      "HIGH",
      0.8,
    );
    const { database } = testDatabase;
    const registered = await database.order.create({
      data: orderData({
        customerId: customer.id,
        createdById: seller.id,
        sellerId: seller.id,
        createdAt: new Date("2026-10-10T10:00:00Z"),
        erpOrderNumber: 1033,
        status: "SENT_TO_ERP" as const,
        totalCents: 359400,
      }),
    });
    const rejected = await database.order.create({
      data: orderData({
        customerId: customer.id,
        createdById: manager.id,
        sellerId: seller.id,
        createdAt: new Date("2026-11-13T10:00:00Z"),
        status: "REJECTED" as const,
        totalCents: 581000,
      }),
    });
    await database.order.create({
      data: orderData({ customerId: otherCustomer.id, createdById: seller.id }),
    });
    const read = (reader: Reader) =>
      request(app)
        .get(`${list}/${customer.id}`)
        .set("Authorization", reader.authorization);

    const managerView = await read(manager);
    expect(managerView.status).toBe(200);
    expect(managerView.body).toMatchObject({
      lastPurchaseDate: "2026-10-10",
      portalOrders: [
        { id: rejected.id, status: "REJECTED" as const, totalCents: 581000 },
        {
          id: registered.id,
          status: "SENT_TO_ERP" as const,
          erpOrderNumber: 1033,
          totalCents: 359400,
        },
      ],
    });
    const sellerView = await read(seller);
    expect(sellerView.status).toBe(200);
    expect(sellerView.body.portalOrders).toMatchObject([{ id: registered.id }]);
    expect((await read(other)).status).toBe(404);
    const financeView = await read(finance);
    expect(financeView.status).toBe(200);
    expect(financeView.body).toEqual({
      lastPurchaseDate: "2026-10-10",
      portalOrders: null,
    });
  });
});
