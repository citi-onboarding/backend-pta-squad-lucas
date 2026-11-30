import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { customerData } from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { seedContracts } from "../../../prisma/seed-contracts.js";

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

describe("client contract seed", () => {
  it("creates the six contracts with their customers and amounts in cents", async () => {
    const { database } = testDatabase;

    await seedContracts(database);

    const contracts = await database.contract.findMany({
      include: { customer: true },
      orderBy: { number: "asc" },
    });
    expect(contracts.map((c) => [c.number, c.customer.erpId])).toEqual([
      ["CF-2025-011", "C0091"],
      ["CF-2025-014", "C0032"],
      ["CF-2025-016", "C0014"],
      ["CF-2025-019", "C0093"],
      ["CF-2026-002", "C0010"],
      ["CF-2026-005", "C0107"],
    ]);
    const byNumber = Object.fromEntries(contracts.map((c) => [c.number, c]));
    expect(byNumber["CF-2025-011"]?.minVolumeCents).toBe(7_000_000);
    expect(byNumber["CF-2025-016"]).toMatchObject({
      minVolumeCents: 5_500_000,
      endDate: new Date("2027-05-15T00:00:00.000Z"),
      hasAmendment: true,
      file: "contracts/CF-2025-016.pdf",
    });
    expect(byNumber["CF-2026-005"]?.autoRenew).toBe(true);
  });

  it("does not duplicate contracts or customers when run twice", async () => {
    const { database } = testDatabase;

    await seedContracts(database);
    await seedContracts(database);

    expect(await database.contract.count()).toBe(6);
    expect(await database.customer.count()).toBe(6);
  });

  it("keeps a customer already synchronized from the ERP", async () => {
    const { database } = testDatabase;
    await database.customer.create({
      data: customerData({
        erpId: "C0091",
        name: "Name from the ERP",
        cnpj: "61636375000137",
      }),
    });

    await seedContracts(database);

    const customer = await database.customer.findUniqueOrThrow({
      where: { erpId: "C0091" },
      include: { contracts: true },
    });
    expect(customer.name).toBe("Name from the ERP");
    expect(customer.contracts.map((c) => c.number)).toEqual(["CF-2025-011"]);
  });

  it("links the contract to the customer the ERP synchronized under another code", async () => {
    const { database } = testDatabase;
    await database.customer.create({
      data: customerData({
        erpId: "C0028",
        name: "Construtora Maracatu Ltda (ERP)",
        cnpj: "85320070000180",
      }),
    });

    await seedContracts(database);

    const contract = await database.contract.findUniqueOrThrow({
      where: { number: "CF-2025-014" },
      include: { customer: true },
    });
    expect(contract.customer.erpId).toBe("C0028");
    expect(contract.customer.name).toBe("Construtora Maracatu Ltda (ERP)");
    expect(
      await database.customer.findUnique({ where: { erpId: "C0032" } }),
    ).toBeNull();
  });

  it("refuses a prototype code that belongs to a customer with another CNPJ", async () => {
    const { database } = testDatabase;
    await database.customer.create({
      data: customerData({ erpId: "C0032", cnpj: "99999999000199" }),
    });

    await expect(seedContracts(database)).rejects.toThrow(/C0032.*CF-2025-014/);
    expect(await database.contract.count()).toBe(0);
    expect(await database.customer.count()).toBe(1);
  });
});
