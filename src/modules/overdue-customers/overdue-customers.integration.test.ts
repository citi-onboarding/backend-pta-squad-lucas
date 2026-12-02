import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  customerData,
  receivableData,
  userData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { PrismaOverdueCustomersRepository } from "./overdue-customers.repository.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

beforeEach(async () => {
  await testDatabase.database.receivable.deleteMany();
  await testDatabase.database.customer.deleteMany();
  await testDatabase.database.user.deleteMany();
});

describe("overdue customers repository", () => {
  it("returns only unpaid receivables with customer details and resolves sellers by ERP name", async () => {
    const { database } = testDatabase;
    const seller = await database.user.create({
      data: userData({
        name: "Rodrigo Albuquerque",
        role: "SELLER",
        erpSellerName: "Rodrigo Albuquerque",
      }),
    });
    const customer = await database.customer.create({
      data: customerData({
        erpId: "C0071",
        name: "Comercial Sobral S.A.",
        erpSellerName: "Rodrigo Albuquerque",
      }),
    });

    await database.receivable.create({
      data: receivableData({
        customerId: customer.id,
        erpId: 901442,
        installment: "2/3",
        amountCents: 1_107_022,
        dueDate: new Date("2026-10-20T00:00:00.000Z"),
        paidAt: null,
        status: "OVERDUE",
      }),
    });
    await database.receivable.create({
      data: receivableData({
        customerId: customer.id,
        erpId: 901443,
        amountCents: 500_000,
        dueDate: new Date("2026-10-01T00:00:00.000Z"),
        paidAt: new Date("2026-10-15T00:00:00.000Z"),
        status: "PAID",
      }),
    });

    const repository = new PrismaOverdueCustomersRepository(database);
    const unpaid = await repository.listUnpaidReceivables();
    const sellersMap = await repository.findSellersByErpName([
      "Rodrigo Albuquerque",
    ]);

    expect(unpaid).toHaveLength(1);
    expect(unpaid[0]).toMatchObject({
      erpId: 901442,
      installment: "2/3",
      amountCents: 1_107_022,
      customer: {
        erpId: "C0071",
        name: "Comercial Sobral S.A.",
        erpSellerName: "Rodrigo Albuquerque",
      },
    });
    expect(sellersMap.get("Rodrigo Albuquerque")).toEqual({
      id: seller.id,
      name: "Rodrigo Albuquerque",
    });
  });
});
