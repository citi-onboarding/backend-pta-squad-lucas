import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  customerData,
  productData,
  receivableData,
  userData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { createTriageReadRepository } from "./triage.repository.js";

// A catalog read of 1000 products and the portfolio of each seller need a
// database of their own, so these reads live apart from the other repository
// tests.
const CATALOG_CAP = 1000;

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

beforeEach(async () => {
  await testDatabase.database.product.deleteMany();
});

describe("triage read repository: catalog for an order proposal", () => {
  it("lists active and inactive products with their fields, ordered by ERP code", async () => {
    const { database } = testDatabase;
    await database.product.createMany({
      data: [
        productData({
          erpId: "P00014",
          description: "Disjuntor DIN monopolar 16A",
          unit: "UN",
          listPriceCents: 1890,
        }),
        productData({
          erpId: "P00050",
          description: "Interruptor paralelo",
          unit: "UN",
          listPriceCents: 1200,
          active: false,
        }),
        productData({
          erpId: "P00002",
          description: "Cabo flexível 2,5mm² 750V",
          unit: "RL",
          listPriceCents: 29900,
        }),
      ],
    });

    const rows = await createTriageReadRepository(
      database,
      "all",
    ).listCatalog();

    expect(rows).toEqual([
      {
        id: expect.any(String),
        erpId: "P00002",
        description: "Cabo flexível 2,5mm² 750V",
        unit: "RL",
        listPriceCents: 29900,
        active: true,
      },
      {
        id: expect.any(String),
        erpId: "P00014",
        description: "Disjuntor DIN monopolar 16A",
        unit: "UN",
        listPriceCents: 1890,
        active: true,
      },
      {
        id: expect.any(String),
        erpId: "P00050",
        description: "Interruptor paralelo",
        unit: "UN",
        listPriceCents: 1200,
        active: false,
      },
    ]);
  });

  it("returns at most 1001 products (the cap and one more, so a larger catalog is noticed), the first ones in ERP code order", async () => {
    const { database } = testDatabase;
    await database.product.createMany({
      data: Array.from({ length: CATALOG_CAP + 5 }, (_, index) =>
        productData({ erpId: `Q${String(index).padStart(5, "0")}` }),
      ),
    });

    const rows = await createTriageReadRepository(
      database,
      "all",
    ).listCatalog();

    expect(rows).toHaveLength(CATALOG_CAP + 1);
    expect(rows[0]?.erpId).toBe("Q00000");
    expect(rows[CATALOG_CAP]?.erpId).toBe("Q01000");
  });

  it("returns the whole catalog to a seller, since products are not in a portfolio", async () => {
    const { database } = testDatabase;
    const seller = await database.user.create({
      data: userData({ role: "SELLER" }),
    });
    await database.product.create({ data: productData({ erpId: "S00001" }) });

    const rows = await createTriageReadRepository(database, {
      sellerId: seller.id,
    }).listCatalog();

    expect(rows.map((row) => row.erpId)).toEqual(["S00001"]);
  });
});

async function newSeller() {
  return testDatabase.database.user.create({
    data: userData({ role: "SELLER" }),
  });
}

// One customer of the seller, one of another seller, and one with no seller.
async function portfolio() {
  const { database } = testDatabase;
  const seller = await newSeller();
  const other = await newSeller();
  const own = await database.customer.create({
    data: customerData({ sellerId: seller.id }),
  });
  const foreign = await database.customer.create({
    data: customerData({ sellerId: other.id }),
  });
  const orphan = await database.customer.create({
    data: customerData({ sellerId: null }),
  });
  return { sellerId: seller.id, own, foreign, orphan };
}

describe("triage read repository: customer checks for an order proposal", () => {
  it("returns the status, the credit limit, and only the unpaid receivables", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({
      data: customerData({ status: "BLOCKED", creditLimitCents: 750_000 }),
    });
    await database.receivable.createMany({
      data: [
        receivableData({
          customerId: customer.id,
          amountCents: 20000,
          status: "OVERDUE",
          dueDate: new Date("2026-12-05"),
        }),
        receivableData({
          customerId: customer.id,
          amountCents: 7000,
          status: "PAID",
          dueDate: new Date("2026-12-01"),
          paidAt: new Date("2026-12-02"),
        }),
        receivableData({
          customerId: customer.id,
          amountCents: 10000,
          status: "OPEN",
          dueDate: new Date("2027-01-10"),
        }),
      ],
    });

    const rows = await createTriageReadRepository(
      database,
      "all",
    ).readCustomerChecks([customer.id]);

    expect(rows).toEqual([
      {
        id: customer.id,
        status: "BLOCKED",
        creditLimitCents: 750_000,
        receivables: [
          {
            amountCents: 20000,
            status: "OVERDUE",
            dueDate: new Date("2026-12-05"),
          },
          {
            amountCents: 10000,
            status: "OPEN",
            dueDate: new Date("2027-01-10"),
          },
        ],
      },
    ]);
  });

  it("returns a customer with no unpaid receivable and an empty list", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({ data: customerData() });
    await database.receivable.create({
      data: receivableData({
        customerId: customer.id,
        status: "PAID",
        paidAt: new Date("2026-11-10"),
      }),
    });

    const rows = await createTriageReadRepository(
      database,
      "all",
    ).readCustomerChecks([customer.id]);

    expect(rows).toEqual([
      {
        id: customer.id,
        status: "ACTIVE",
        creditLimitCents: 5_000_000,
        receivables: [],
      },
    ]);
  });

  it("returns the customers in the order of the requested ids and skips unknown ids", async () => {
    const { database } = testDatabase;
    const first = await database.customer.create({ data: customerData() });
    const second = await database.customer.create({ data: customerData() });

    const rows = await createTriageReadRepository(
      database,
      "all",
    ).readCustomerChecks([
      second.id,
      "00000000-0000-4000-8000-000000000000",
      first.id,
    ]);

    expect(rows.map((row) => row.id)).toEqual([second.id, first.id]);
  });

  it("gives a seller only the customers of the portfolio", async () => {
    const { database } = testDatabase;
    const { sellerId, own, foreign, orphan } = await portfolio();
    await database.receivable.createMany({
      data: [own, foreign, orphan].map((customer) =>
        receivableData({ customerId: customer.id }),
      ),
    });

    const rows = await createTriageReadRepository(database, {
      sellerId,
    }).readCustomerChecks([foreign.id, own.id, orphan.id]);

    expect(rows.map((row) => row.id)).toEqual([own.id]);
    expect(rows[0]?.receivables).toHaveLength(1);
  });

  it("gives a manager every customer, whoever owns it", async () => {
    const { database } = testDatabase;
    const { own, foreign, orphan } = await portfolio();

    const rows = await createTriageReadRepository(
      database,
      "all",
    ).readCustomerChecks([foreign.id, orphan.id, own.id]);

    expect(rows.map((row) => row.id)).toEqual([foreign.id, orphan.id, own.id]);
  });

  it("answers an empty list of ids with nothing and without a query", async () => {
    let queries = 0;
    const countingDatabase = new Proxy(testDatabase.database, {
      get(target, property, receiver) {
        queries += 1;
        return Reflect.get(target, property, receiver);
      },
    });

    const rows = await createTriageReadRepository(
      countingDatabase,
      "all",
    ).readCustomerChecks([]);

    expect(rows).toEqual([]);
    expect(queries).toBe(0);
  });
});
