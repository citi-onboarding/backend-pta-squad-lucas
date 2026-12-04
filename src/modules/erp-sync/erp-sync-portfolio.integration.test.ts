import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  CUSTOMERS,
  createFakeErp,
  erpCustomer,
  required,
} from "../../../tests/support/fake-erp.js";
import { rejectSellerLinkChanges } from "../../../tests/support/seller-link-failure.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { userData } from "../../../tests/support/data-factories.js";
import { ErpError } from "../../shared/erp/erp-error.js";
import { PrismaErpSyncRepository } from "./erp-sync.repository.js";
import { createErpSyncService } from "./erp-sync.service.js";
import type { RunRecord } from "./erp-sync.service.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers", "products", "sync_runs" CASCADE',
  );
});

// Customers C1..C4 and the sellers the tests register around them. Only the
// ERP boundary is faked.
function setup(sellerNames: string[]) {
  const fakeErp = createFakeErp({
    customers: sellerNames.map((vendedor, index) =>
      erpCustomer(index + 1, { vendedor }),
    ),
    products: [],
    receivables: [],
  });
  const service = createErpSyncService({
    erp: fakeErp.erp,
    repository: new PrismaErpSyncRepository(testDatabase.database),
    now: () => new Date("2026-11-27T10:00:00.000Z"),
    logger: {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  });
  return { service, erpState: fakeErp.state };
}

async function runToEnd(context: ReturnType<typeof setup>): Promise<RunRecord> {
  const started = await context.service.startRun("MANUAL");
  return required(started).completion;
}

function createAccount(
  role: "SELLER" | "MANAGER",
  erpSellerName: string,
  name = erpSellerName,
) {
  return testDatabase.database.user.create({
    data: userData({ role, name, erpSellerName }),
  });
}

// Arranges an earlier state directly, so it does not depend on the new behavior.
function linkCustomer(erpId: string, sellerId: string | null) {
  return testDatabase.database.customer.update({
    where: { erpId },
    data: { sellerId },
  });
}

function storedCustomers() {
  return testDatabase.database.customer.findMany({
    orderBy: { erpId: "asc" },
  });
}

function links(customers: { erpId: string; sellerId: string | null }[]) {
  return Object.fromEntries(
    customers.map((customer) => [customer.erpId, customer.sellerId]),
  );
}

describe("customer portfolio during ERP synchronization, with PostgreSQL", () => {
  it("fills and repairs links of imported customers when the ERP sends no change, then leaves them alone", async () => {
    const context = setup([
      "Ana Souza ",
      "Ana Souza",
      "Bruno Reis",
      "   ",
      "Carla Dias",
      "",
    ]);
    await runToEnd(context);
    // The ERP only sends text, so a customer without a seller name is arranged
    // directly; the snapshot reads it as the empty text the ERP still sends.
    await testDatabase.database.customer.update({
      where: { erpId: "C6" },
      data: { erpSellerName: null },
    });
    const ana = await createAccount("SELLER", "Ana Souza ", "Ana Souza");
    const bruno = await createAccount("SELLER", "Bruno Reis");
    // A blank-named seller and a non-seller account never receive customers.
    await createAccount("SELLER", "   ", "Blank Name");
    await createAccount("MANAGER", "Carla Dias");
    // C3 holds a stale link to another seller.
    await linkCustomer("C3", ana.id);

    const second = await runToEnd(context);

    expect(second.result).toBe("SUCCESS");
    expect(second.recordsChanged).toBe(0);
    const afterSecond = await storedCustomers();
    expect(links(afterSecond)).toEqual({
      C1: ana.id,
      C2: null,
      C3: bruno.id,
      C4: null,
      C5: null,
      C6: null,
    });
    expect(
      afterSecond.map(({ erpId, erpSellerName }) => [erpId, erpSellerName]),
    ).toEqual([
      ["C1", "Ana Souza "],
      ["C2", "Ana Souza"],
      ["C3", "Bruno Reis"],
      ["C4", "   "],
      ["C5", "Carla Dias"],
      ["C6", null],
    ]);

    const third = await runToEnd(context);

    expect(third.recordsChanged).toBe(0);
    expect(await storedCustomers()).toEqual(afterSecond);
  });

  it("moves a transferred customer to the new seller and clears the link when the new name has no account", async () => {
    const context = setup(["Ana Souza", "Ana Souza", "Ana Souza"]);
    await runToEnd(context);
    const ana = await createAccount("SELLER", "Ana Souza");
    const bruno = await createAccount("SELLER", "Bruno Reis");
    for (const erpId of ["C1", "C2", "C3"]) {
      await linkCustomer(erpId, ana.id);
    }
    const before = await storedCustomers();
    context.erpState.data.customers = [
      erpCustomer(1, { vendedor: "Bruno Reis" }),
      erpCustomer(2, { vendedor: "Diego Lima" }),
      erpCustomer(3, { vendedor: "Ana Souza" }),
    ];

    const run = await runToEnd(context);

    expect(run.result).toBe("SUCCESS");
    // Only the two ERP changes count; the derived links do not.
    expect(run.recordsChanged).toBe(2);
    const after = await storedCustomers();
    expect(links(after)).toEqual({ C1: bruno.id, C2: null, C3: ana.id });
    expect(after.map((customer) => customer.erpSellerName)).toEqual([
      "Bruno Reis",
      "Diego Lima",
      "Ana Souza",
    ]);
    expect(after[2]?.updatedAt).toEqual(before[2]?.updatedAt);
  });

  it("keeps the previous fields and links when the database refuses the new link", async () => {
    const context = setup(["Ana Souza", "Ana Souza"]);
    await runToEnd(context);
    const ana = await createAccount("SELLER", "Ana Souza");
    await createAccount("SELLER", "Bruno Reis");
    await linkCustomer("C1", ana.id);
    const before = await storedCustomers();
    context.erpState.data.customers = [
      erpCustomer(1, { vendedor: "Bruno Reis", limiteCreditoCentavos: 42 }),
      erpCustomer(2, { vendedor: "Ana Souza" }),
    ];
    const restore = await rejectSellerLinkChanges(testDatabase.database);

    let run: RunRecord;
    try {
      run = await runToEnd(context);
    } finally {
      await restore();
    }

    expect(run.result).toBe("FAILED");
    expect(run.recordsChanged).toBe(0);
    expect(await storedCustomers()).toEqual(before);
    expect(links(before)).toEqual({ C1: ana.id, C2: null });
  });

  it("keeps the previous links when the ERP cannot be read", async () => {
    const context = setup(["Ana Souza"]);
    await runToEnd(context);
    const ana = await createAccount("SELLER", "Ana Souza");
    await linkCustomer("C1", ana.id);
    const before = await storedCustomers();
    context.erpState.failures.set(
      CUSTOMERS,
      new ErpError({ kind: "network", path: CUSTOMERS, attempts: 5 }),
    );

    const run = await runToEnd(context);

    expect(run.result).not.toBe("SUCCESS");
    expect(await storedCustomers()).toEqual(before);
  });
});
