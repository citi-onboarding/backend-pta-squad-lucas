import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  contractData,
  customerData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { PrismaContractsRepository } from "./contracts.repository.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

beforeEach(async () => {
  await testDatabase.database.contract.deleteMany();
  await testDatabase.database.customer.deleteMany();
});

describe("contracts repository", () => {
  it("returns each contract with its customer name and ERP code", async () => {
    const { database } = testDatabase;
    const customer = await database.customer.create({
      data: customerData({ erpId: "C0093", name: "Construções Ipojuca S.A." }),
    });
    await database.contract.create({
      data: contractData({
        customerId: customer.id,
        number: "CF-2025-019",
        endDate: new Date("2026-12-09T00:00:00.000Z"),
        noticeDays: 15,
        autoRenew: false,
        hasAmendment: true,
      }),
    });

    const records = await new PrismaContractsRepository(
      database,
    ).listWithCustomer();

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      number: "CF-2025-019",
      endDate: new Date("2026-12-09T00:00:00.000Z"),
      noticeDays: 15,
      autoRenew: false,
      hasAmendment: true,
      customer: { erpId: "C0093", name: "Construções Ipojuca S.A." },
    });
  });
});

describe("contracts repository registration", () => {
  async function newCustomer() {
    return testDatabase.database.customer.create({
      data: customerData({ erpId: "C0093", name: "Construções Ipojuca S.A." }),
    });
  }

  function data(customerId: string, number = "CF-2025-019") {
    return {
      number,
      customerId,
      startDate: new Date("2025-12-10T00:00:00.000Z"),
      endDate: new Date("2026-12-09T00:00:00.000Z"),
      noticeDays: 15,
      autoRenew: false,
      hasAmendment: false,
      paymentTerms: "Boleto em 28 dias",
      minVolumeCents: 3_500_000,
    };
  }

  it("stores the contract at UTC midnight with no file and returns it with its customer", async () => {
    const { database } = testDatabase;
    const customer = await newCustomer();
    const repository = new PrismaContractsRepository(database);

    const created = await repository.create(data(customer.id));

    expect(created).toMatchObject({
      number: "CF-2025-019",
      endDate: new Date("2026-12-09T00:00:00.000Z"),
      noticeDays: 15,
      customer: { erpId: "C0093", name: "Construções Ipojuca S.A." },
    });
    const stored = await database.contract.findUniqueOrThrow({
      where: { number: "CF-2025-019" },
    });
    expect(stored).toMatchObject({
      customerId: customer.id,
      startDate: new Date("2025-12-10T00:00:00.000Z"),
      endDate: new Date("2026-12-09T00:00:00.000Z"),
      paymentTerms: "Boleto em 28 dias",
      minVolumeCents: 3_500_000,
      file: null,
    });
    expect(await repository.listWithCustomer()).toHaveLength(1);
  });

  it("answers null for a number that is already stored and keeps the stored one", async () => {
    const customer = await newCustomer();
    const repository = new PrismaContractsRepository(testDatabase.database);
    await repository.create(data(customer.id));

    const duplicate = await repository.create({
      ...data(customer.id),
      paymentTerms: "Other terms",
    });

    expect(duplicate).toBeNull();
    const stored = await testDatabase.database.contract.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.paymentTerms).toBe("Boleto em 28 dias");
  });

  it("stores one contract when two creations of the same number race", async () => {
    const customer = await newCustomer();
    const repository = new PrismaContractsRepository(testDatabase.database);

    const results = await Promise.all([
      repository.create(data(customer.id, "CF-RACE-1")),
      repository.create(data(customer.id, "CF-RACE-1")),
    ]);

    expect(results.filter((result) => result === null)).toHaveLength(1);
    expect(await testDatabase.database.contract.count()).toBe(1);
  });

  it("tells whether a customer exists", async () => {
    const customer = await newCustomer();
    const repository = new PrismaContractsRepository(testDatabase.database);

    expect(await repository.customerExists(customer.id)).toBe(true);
    expect(
      await repository.customerExists("4f9d5c1e-2b7a-4c3e-9a51-0d6f1e2a3b4c"),
    ).toBe(false);
  });
});
