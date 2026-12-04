import { createHash, randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { customerData, userData } from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Change s2-02-customer-search, cycle 1: the seller portfolio (RN-08) and the
// role access of the customer search and the customer card. Invented data that
// exists only inside the isolated test database and app.
const CUSTOMERS = "/api/v1/customers";
const NOT_FOUND_PROBLEM = {
  type: "about:blank",
  title: "Not Found",
  status: 404,
  detail: "The requested resource was not found.",
};

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  // The ERP service is an external boundary and is never called here.
  const erpSyncService = {
    startRun: vi.fn(),
    getStatus: vi.fn(),
    listRuns: vi.fn(),
    recoverInterruptedRuns: vi.fn(),
    waitForIdle: vi.fn(),
  } as unknown as ErpSyncService;
  app = createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    erpSyncService,
  });
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers" CASCADE',
  );
});

async function createUser(role: Role) {
  const user = await testDatabase.database.user.create({
    data: userData({ role }),
  });
  const token = randomBytes(32).toString("base64url");
  await testDatabase.database.session.create({
    data: {
      userId: user.id,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
      lastUsedAt: new Date(),
    },
  });
  return { id: user.id, authorization: `Bearer ${token}` };
}

function createCustomer(name: string, sellerId: string | null) {
  return testDatabase.database.customer.create({
    data: customerData({ name, sellerId }),
  });
}

function search(authorization: string, query: Record<string, string>) {
  return request(app)
    .get(CUSTOMERS)
    .query(query)
    .set("Authorization", authorization);
}

function readCard(authorization: string, customerId: string) {
  return request(app)
    .get(`${CUSTOMERS}/${customerId}`)
    .set("Authorization", authorization);
}

function customerIds(body: { customers?: { id: string }[] }): string[] {
  return (body.customers ?? []).map((customer) => customer.id);
}

function problemOf(body: Record<string, unknown>) {
  return {
    type: body.type,
    title: body.title,
    status: body.status,
    detail: body.detail,
  };
}

describe("customer search portfolio scope (RN-08)", () => {
  it("returns to a seller only the matching customers of their own portfolio", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    const own = await createCustomer("Construtora Maracatu Ltda", sellerA.id);
    await createCustomer("Construtora Maracatu Norte Ltda", sellerB.id);

    const response = await search(sellerA.authorization, { q: "maracatu" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([own.id]);
  });

  it("hides customers without a seller from a seller", async () => {
    const seller = await createUser("SELLER");
    const own = await createCustomer("Maracatu Own Ltda", seller.id);
    await createCustomer("Maracatu Unlinked Ltda", null);

    const response = await search(seller.authorization, { q: "maracatu" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([own.id]);
  });

  it("applies the 20-result limit after the seller's portfolio", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    for (let index = 1; index <= 21; index += 1) {
      await createCustomer(
        `Maracatu B ${String(index).padStart(2, "0")}`,
        sellerB.id,
      );
    }
    // Sorted last by name, so a limit applied before the scope would drop it.
    const own = await createCustomer("Zz Maracatu A", sellerA.id);

    const response = await search(sellerA.authorization, { q: "maracatu" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([own.id]);
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "returns every portfolio, unlinked customers included, to %s",
    async (role) => {
      const user = await createUser(role);
      const sellerA = await createUser("SELLER");
      const sellerB = await createUser("SELLER");
      const ofA = await createCustomer("Maracatu A Ltda", sellerA.id);
      const ofB = await createCustomer("Maracatu B Ltda", sellerB.id);
      const unlinked = await createCustomer("Maracatu C Ltda", null);

      const response = await search(user.authorization, { q: "maracatu" });

      expect(response.status).toBe(200);
      const ids = customerIds(response.body);
      expect(ids).toHaveLength(3);
      expect(ids).toEqual(
        expect.arrayContaining([ofA.id, ofB.id, unlinked.id]),
      );
    },
  );

  it("rejects a seller's attempt to pick another portfolio through the query", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    await createCustomer("Maracatu B Ltda", sellerB.id);

    const response = await search(sellerA.authorization, {
      q: "maracatu",
      sellerId: sellerB.id,
    });

    expect(response.status).toBe(400);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    expect(response.body).not.toHaveProperty("customers");
  });
});

describe("customer card portfolio scope (RN-08)", () => {
  it("returns the card of a customer in the seller's own portfolio", async () => {
    const seller = await createUser("SELLER");
    const own = await createCustomer("Maracatu Own Ltda", seller.id);

    const response = await readCard(seller.authorization, own.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: own.id });
  });

  it("answers another seller's customer, an unlinked customer and an unknown ID with the same 404", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    const ofB = await createCustomer("Maracatu B Ltda", sellerB.id);
    const unlinked = await createCustomer("Maracatu Unlinked Ltda", null);

    const responses = [
      await readCard(sellerA.authorization, ofB.id),
      await readCard(sellerA.authorization, unlinked.id),
      await readCard(sellerA.authorization, randomUUID()),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(problemOf(response.body)).toEqual(NOT_FOUND_PROBLEM);
      const serialized = JSON.stringify(response.body);
      for (const hidden of [ofB, unlinked]) {
        expect(serialized).not.toContain(hidden.name);
        expect(serialized).not.toContain(hidden.cnpj);
      }
    }
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "returns any card to %s",
    async (role) => {
      const user = await createUser(role);
      const seller = await createUser("SELLER");
      const ofSeller = await createCustomer("Maracatu A Ltda", seller.id);
      const unlinked = await createCustomer("Maracatu Unlinked Ltda", null);

      for (const customer of [ofSeller, unlinked]) {
        const response = await readCard(user.authorization, customer.id);

        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ id: customer.id });
      }
    },
  );

  it("moves card access with the customer's portfolio", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    const customer = await createCustomer("Maracatu Moving Ltda", sellerA.id);
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { sellerId: sellerB.id },
    });

    const toNewSeller = await readCard(sellerB.authorization, customer.id);
    const toPreviousSeller = await readCard(sellerA.authorization, customer.id);

    expect(toNewSeller.status).toBe(200);
    expect(toNewSeller.body).toMatchObject({ id: customer.id });
    expect(toPreviousSeller.status).toBe(404);
    expect(problemOf(toPreviousSeller.body)).toEqual(NOT_FOUND_PROBLEM);
  });
});

describe("customer routes access", () => {
  it("answers 403 to an ADMIN on the search and on the card", async () => {
    const admin = await createUser("ADMIN");
    const customer = await createCustomer("Maracatu Ltda", null);

    const responses = [
      await search(admin.authorization, { q: "maracatu" }),
      await readCard(admin.authorization, customer.id),
    ];

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(JSON.stringify(response.body)).not.toContain(customer.name);
    }
  });

  it("answers 401 without a session on the search and on the card", async () => {
    const customer = await createCustomer("Maracatu Ltda", null);

    const responses = [
      await request(app).get(CUSTOMERS).query({ q: "maracatu" }),
      await request(app).get(`${CUSTOMERS}/${customer.id}`),
    ];

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(JSON.stringify(response.body)).not.toContain(customer.name);
    }
  });
});
