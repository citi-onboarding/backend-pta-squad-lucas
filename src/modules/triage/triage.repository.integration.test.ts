import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  contractData,
  customerData,
  productData,
  receivableData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import type { Database } from "../../shared/database/create-database.js";
import { createTriageReadRepository } from "./triage.repository.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

// A unique word, so rows created by other tests never match a search.
function token(): string {
  return randomUUID().slice(0, 8);
}

describe("triage read repository: customers", () => {
  it("finds the customers that own a CNPJ, ordered by name then ERP code", async () => {
    const { database } = testDatabase;
    const cnpj = "98765432000198";
    await database.customer.createMany({
      data: [
        customerData({ erpId: "Z-2", name: "Beta Loja", cnpj }),
        customerData({ erpId: "Z-1", name: "Beta Loja", cnpj }),
        customerData({ erpId: "Z-0", name: "Alfa Loja", cnpj }),
        customerData({ name: "Other", cnpj: "11111111000191" }),
      ],
    });

    const rows = await createTriageReadRepository(database).findCustomers(
      { cnpj },
      20,
    );

    expect(rows.map((row) => row.erpId)).toEqual(["Z-0", "Z-1", "Z-2"]);
  });

  it("finds customers by a name fragment without caring about case or folding accents", async () => {
    const { database } = testDatabase;
    const word = `silva-${token()}`;
    await database.customer.createMany({
      data: [
        customerData({ name: `Comercial ${word.toUpperCase()} Ltda` }),
        customerData({ name: `Comércio ${word.replace("silva", "silvá")}` }),
      ],
    });

    const rows = await createTriageReadRepository(database).findCustomers(
      { name: word },
      20,
    );

    expect(rows.map((row) => row.name)).toEqual([
      `Comercial ${word.toUpperCase()} Ltda`,
    ]);
  });

  it("returns at most the requested number of customers, the first ones in order", async () => {
    const { database } = testDatabase;
    const word = token();
    await database.customer.createMany({
      data: Array.from({ length: 25 }, (_, index) =>
        customerData({
          erpId: `L-${word}-${String(index).padStart(2, "0")}`,
          name: `${word} Loja`,
        }),
      ),
    });

    const rows = await createTriageReadRepository(database).findCustomers(
      { name: word },
      20,
    );

    expect(rows).toHaveLength(20);
    expect(rows[0]?.erpId).toBe(`L-${word}-00`);
    expect(rows[19]?.erpId).toBe(`L-${word}-19`);
  });
});

describe("triage read repository: receivables", () => {
  it("lists only the customer's receivables, ordered by due date then ERP id", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({ data: customerData() });
    const other = await database.customer.create({ data: customerData() });
    const later = await database.receivable.create({
      data: receivableData({
        customerId: customer.id,
        dueDate: new Date("2026-12-10"),
      }),
    });
    const sameDayHigh = await database.receivable.create({
      data: receivableData({
        customerId: customer.id,
        erpId: 800_002,
        dueDate: new Date("2026-11-01"),
      }),
    });
    const sameDayLow = await database.receivable.create({
      data: receivableData({
        customerId: customer.id,
        erpId: 800_001,
        dueDate: new Date("2026-11-01"),
      }),
    });
    await database.receivable.create({
      data: receivableData({ customerId: other.id }),
    });

    const rows = await createTriageReadRepository(database).listReceivables(
      customer.id,
      20,
    );

    expect(rows.map((row) => row.id)).toEqual([
      sameDayLow.id,
      sameDayHigh.id,
      later.id,
    ]);
  });

  it("returns the stored status and never computes an overdue status", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({ data: customerData() });
    await database.receivable.create({
      data: receivableData({
        customerId: customer.id,
        dueDate: new Date("2020-01-01"),
        status: "OPEN",
      }),
    });

    const [row] = await createTriageReadRepository(database).listReceivables(
      customer.id,
      20,
    );

    expect(row).toMatchObject({
      status: "OPEN",
      paidAt: null,
      dueDate: new Date("2020-01-01"),
    });
    expect(row).not.toHaveProperty("overdue");
    expect(row).not.toHaveProperty("daysLate");
  });

  it("returns at most the requested number of receivables", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({ data: customerData() });
    for (let index = 0; index < 22; index += 1) {
      await database.receivable.create({
        data: receivableData({ customerId: customer.id }),
      });
    }

    const rows = await createTriageReadRepository(database).listReceivables(
      customer.id,
      20,
    );

    expect(rows).toHaveLength(20);
  });
});

describe("triage read repository: products", () => {
  it("finds products by a description fragment, ordered by description then ERP code", async () => {
    const { database } = testDatabase;
    const word = token();
    await database.product.createMany({
      data: [
        productData({ erpId: "PX-2", description: `${word} Rice 5 kg` }),
        productData({ erpId: "PX-1", description: `${word} Rice 5 kg` }),
        productData({ erpId: "PX-0", description: `${word} Beans 1 kg` }),
        productData({ description: "Unrelated product" }),
      ],
    });

    const rows = await createTriageReadRepository(database).listProducts(
      word.toUpperCase(),
      20,
    );

    expect(rows.map((row) => row.erpId)).toEqual(["PX-0", "PX-1", "PX-2"]);
  });

  it("returns at most the requested number of products", async () => {
    const { database } = testDatabase;
    const word = token();
    await database.product.createMany({
      data: Array.from({ length: 21 }, () =>
        productData({ description: `${word} item` }),
      ),
    });

    const rows = await createTriageReadRepository(database).listProducts(
      word,
      20,
    );

    expect(rows).toHaveLength(20);
  });
});

describe("triage read repository: contracts", () => {
  it("lists only the customer's contracts, ordered by start date then number", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({ data: customerData() });
    const other = await database.customer.create({ data: customerData() });
    const late = await database.contract.create({
      data: contractData({
        customerId: customer.id,
        number: `Z-${token()}`,
        startDate: new Date("2026-06-01"),
      }),
    });
    const earlyB = await database.contract.create({
      data: contractData({
        customerId: customer.id,
        number: `B-${token()}`,
        startDate: new Date("2026-01-01"),
      }),
    });
    const earlyA = await database.contract.create({
      data: contractData({
        customerId: customer.id,
        number: `A-${token()}`,
        startDate: new Date("2026-01-01"),
      }),
    });
    await database.contract.create({
      data: contractData({ customerId: other.id }),
    });

    const rows = await createTriageReadRepository(database).listContracts(
      customer.id,
      20,
    );

    expect(rows.map((row) => row.id)).toEqual([earlyA.id, earlyB.id, late.id]);
  });

  it("returns the stored terms and never computes a notice or expiry status", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({ data: customerData() });
    await database.contract.create({
      data: contractData({
        customerId: customer.id,
        endDate: new Date("2020-12-31"),
        noticeDays: 45,
      }),
    });

    const [row] = await createTriageReadRepository(database).listContracts(
      customer.id,
      20,
    );

    expect(row).toMatchObject({
      noticeDays: 45,
      endDate: new Date("2020-12-31"),
    });
    expect(row).not.toHaveProperty("noticeStatus");
    expect(row).not.toHaveProperty("expired");
  });
});

// Wraps the database so that every call made on the four tables is recorded.
function recordCalls(database: Database): {
  wrapped: Database;
  calls: string[];
} {
  const calls: string[] = [];
  const wrapped = new Proxy(database, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      const name = String(property);
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          calls.push(name);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      if (typeof value === "object" && value !== null) {
        return new Proxy(value, {
          get(delegate, method, delegateReceiver) {
            const member: unknown = Reflect.get(
              delegate,
              method,
              delegateReceiver,
            );
            if (typeof member !== "function") {
              return member;
            }
            return (...args: unknown[]) => {
              calls.push(`${name}.${String(method)}`);
              return (member as (...a: unknown[]) => unknown).apply(
                delegate,
                args,
              );
            };
          },
        });
      }
      return value;
    },
  });
  return { wrapped, calls };
}

describe("triage read repository is read-only", () => {
  it("only ever reads, and changes no row", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({
      data: customerData({ name: `${token()} Loja` }),
    });
    await database.receivable.create({
      data: receivableData({ customerId: customer.id }),
    });
    await database.contract.create({
      data: contractData({ customerId: customer.id }),
    });
    await database.product.create({ data: productData() });
    const countRows = async () =>
      Promise.all([
        database.customer.count(),
        database.receivable.count(),
        database.product.count(),
        database.contract.count(),
      ]);
    const before = await countRows();
    const { wrapped, calls } = recordCalls(database);
    const repository = createTriageReadRepository(wrapped);

    await repository.findCustomers({ name: "Loja" }, 20);
    await repository.findCustomers({ cnpj: customer.cnpj }, 20);
    await repository.listReceivables(customer.id, 20);
    await repository.listProducts("Product", 20);
    await repository.listContracts(customer.id, 20);

    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call).toMatch(
        /^(customer|receivable|product|contract)\.(findMany|findFirst|findUnique|count)$/,
      );
    }
    expect(await countRows()).toEqual(before);
  });
});
