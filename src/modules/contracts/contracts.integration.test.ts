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
