import { createHash, randomBytes } from "node:crypto";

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

import {
  customerData,
  receivableData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  createFakeRefreshErp,
  erpCustomerRecord,
  erpReceivableRecord,
} from "../../tests/support/fake-refresh-erp.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { Role } from "../shared/database/generated/enums.js";
import { ErpError } from "../shared/erp/erp-error.js";
import { createApp } from "./create-app.js";

// Change s3-09-customer-refresh: POST /api/v1/customers/:id/refresh with
// PostgreSQL and a fake ERP. Invented data that exists only inside the isolated
// test database and app; the real ERP is never called.
const CUSTOMERS = "/api/v1/customers";
const NOW = "2026-12-10T15:00:00.000Z";
const NOT_FOUND_PROBLEM = {
  type: "about:blank",
  title: "Not Found",
  status: 404,
  detail: "The requested resource was not found.",
};

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;
let erp: ReturnType<typeof createFakeRefreshErp>["state"];
let currentTime = new Date(NOW);

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  const fake = createFakeRefreshErp();
  erp = fake.state;
  app = createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    erpSyncService: {
      startRun: vi.fn(),
      getStatus: vi.fn(),
      listRuns: vi.fn(),
      recoverInterruptedRuns: vi.fn(),
      waitForIdle: vi.fn(),
    },
    now: () => currentTime,
    customerRefreshErp: fake.erp,
  });
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers" CASCADE',
  );
  currentTime = new Date(NOW);
  erp.customers.clear();
  erp.receivables = [];
  erp.calls = [];
  erp.failures.clear();
  erp.receivablesPage = undefined;
  erp.gate = undefined;
});

async function createUser(role: Role, overrides: object = {}) {
  const user = await testDatabase.database.user.create({
    data: userData({ role, ...overrides }),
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

async function createCustomer(sellerId: string | null = null) {
  const customer = await testDatabase.database.customer.create({
    data: customerData({
      name: "Stored name Ltda",
      creditLimitCents: 1_000_000,
      sellerId,
    }),
  });
  erp.customers.set(customer.erpId, erpCustomerRecord(customer.erpId));
  return customer;
}

function createReceivable(
  customerId: string,
  erpId: number,
  overrides: object = {},
) {
  return testDatabase.database.receivable.create({
    data: receivableData({
      customerId,
      erpId,
      amountCents: 100_000,
      dueDate: new Date("2026-12-20T00:00:00.000Z"),
      ...overrides,
    }),
  });
}

function refresh(authorization: string, customerId: string) {
  return request(app)
    .post(`${CUSTOMERS}/${customerId}/refresh`)
    .set("Authorization", authorization);
}

function readCard(authorization: string, customerId: string) {
  return request(app)
    .get(`${CUSTOMERS}/${customerId}`)
    .set("Authorization", authorization);
}

function problemOf(body: Record<string, unknown>) {
  return {
    type: body.type,
    title: body.title,
    status: body.status,
    detail: body.detail,
  };
}

async function storedState(customerId: string) {
  const { database } = testDatabase;
  return {
    customer: await database.customer.findUniqueOrThrow({
      where: { id: customerId },
    }),
    receivables: await database.receivable.findMany({
      where: { customerId },
      orderBy: { erpId: "asc" },
    }),
  };
}

describe("customer refresh content", () => {
  it("updates the registration and the receivables and recomputes the available credit", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    await createReceivable(customer.id, 501, { amountCents: 300_000 });
    erp.customers.set(
      customer.erpId,
      erpCustomerRecord(customer.erpId, {
        razaoSocial: "Renamed in the ERP Ltda",
        limiteCreditoCentavos: 2_000_000,
        status: "BLOQUEADO",
      }),
    );
    erp.receivables = [
      erpReceivableRecord(501, customer.erpId, { valorCentavos: 300_000 }),
      erpReceivableRecord(502, customer.erpId, { valorCentavos: 250_000 }),
    ];

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: customer.id,
      erpId: customer.erpId,
      name: "Renamed in the ERP Ltda",
      status: "BLOCKED",
      city: "Olinda",
      credit: {
        limitCents: 2_000_000,
        openCents: 550_000,
        overdueCents: 0,
        availableCents: 1_450_000,
      },
      newOrder: { allowed: false, reason: "customer-not-active" },
      erpRefreshedAt: NOW,
    });
    const stored = await storedState(customer.id);
    expect(stored.customer).toMatchObject({
      name: "Renamed in the ERP Ltda",
      creditLimitCents: 2_000_000,
      status: "BLOCKED",
      erpRefreshedAt: new Date(NOW),
    });
    expect(stored.receivables.map((row) => row.erpId)).toEqual([501, 502]);
  });

  it("stops counting a receivable paid in the ERP as open", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    await createReceivable(customer.id, 601, { amountCents: 400_000 });
    await createReceivable(customer.id, 602, {
      amountCents: 150_000,
      dueDate: new Date("2026-11-01T00:00:00.000Z"),
      status: "OVERDUE",
    });
    erp.receivables = [
      erpReceivableRecord(601, customer.erpId, {
        valorCentavos: 400_000,
        status: "PAGO",
        pagamento: "2026-12-09",
      }),
      erpReceivableRecord(602, customer.erpId, {
        valorCentavos: 150_000,
        vencimento: "2026-11-01",
        status: "VENCIDO",
      }),
    ];

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body.credit).toEqual({
      limitCents: 2_000_000,
      openCents: 0,
      overdueCents: 150_000,
      availableCents: 1_850_000,
    });
    const paid = await testDatabase.database.receivable.findUniqueOrThrow({
      where: { erpId: 601 },
    });
    expect(paid.status).toBe("PAID");
    expect(paid.paidAt).toEqual(new Date("2026-12-09T00:00:00.000Z"));
  });

  it("keeps a stored receivable the ERP no longer returns", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    await createReceivable(customer.id, 701);

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body.credit.openCents).toBe(100_000);
    expect((await storedState(customer.id)).receivables).toHaveLength(1);
  });

  it("moves the customer to the portfolio of the new ERP seller", async () => {
    const manager = await createUser("MANAGER");
    const oldSeller = await createUser("SELLER");
    await createUser("SELLER", { erpSellerName: "New Seller Invented" });
    const customer = await createCustomer(oldSeller.id);
    erp.customers.set(
      customer.erpId,
      erpCustomerRecord(customer.erpId, { vendedor: "New Seller Invented" }),
    );

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body.erpSellerName).toBe("New Seller Invented");
    expect((await readCard(oldSeller.authorization, customer.id)).status).toBe(
      404,
    );
  });

  it("keeps stored data read after this refresh started", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    const later = new Date("2026-12-10T15:10:00.000Z");
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { erpRefreshedAt: later },
    });

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body.name).toBe("Stored name Ltda");
    expect(response.body.erpRefreshedAt).toBe(later.toISOString());
  });
});

describe("customer refresh time on the card", () => {
  it("shows null for a customer never refreshed", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();

    const response = await readCard(manager.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body.erpRefreshedAt).toBeNull();
  });

  it("shows the time of the last refresh", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    await refresh(manager.authorization, customer.id);
    currentTime = new Date("2026-12-10T16:00:00.000Z");

    const response = await readCard(manager.authorization, customer.id);

    expect(response.body.erpRefreshedAt).toBe(NOW);
  });
});

describe("customer refresh ERP failures", () => {
  it("answers 503 and changes nothing when the ERP does not answer", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    await createReceivable(customer.id, 801);
    erp.customers.set(
      customer.erpId,
      erpCustomerRecord(customer.erpId, { razaoSocial: "Never stored" }),
    );
    erp.failures.set(
      "/v1/titulos",
      new ErpError({ kind: "timeout", path: "/v1/titulos", attempts: 2 }),
    );
    const before = await storedState(customer.id);

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(503);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    expect(problemOf(response.body as Record<string, unknown>)).toEqual({
      type: "about:blank",
      title: "Service Unavailable",
      status: 503,
      detail: "The ERP is unavailable. Try again later.",
    });
    expect(JSON.stringify(response.body)).not.toContain("/v1/titulos");
    expect(await storedState(customer.id)).toEqual(before);
  });

  it("answers 503 and changes nothing when the ERP rate limit is exhausted", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    erp.failures.set(
      "/v1/clientes/",
      new ErpError({
        kind: "http",
        status: 429,
        path: "/v1/clientes",
        attempts: 2,
      }),
    );
    const before = await storedState(customer.id);

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(503);
    expect(await storedState(customer.id)).toEqual(before);
  });

  it("answers 502 and writes nothing when one receivable is invalid", async () => {
    const manager = await createUser("MANAGER");
    const customer = await createCustomer();
    await createReceivable(customer.id, 901);
    erp.customers.set(
      customer.erpId,
      erpCustomerRecord(customer.erpId, { razaoSocial: "Never stored" }),
    );
    erp.receivables = [
      erpReceivableRecord(901, customer.erpId, { status: "PAGO" }),
      erpReceivableRecord(902, customer.erpId, { vencimento: "not a date" }),
    ];
    const before = await storedState(customer.id);

    const response = await refresh(manager.authorization, customer.id);

    expect(response.status).toBe(502);
    expect(problemOf(response.body as Record<string, unknown>)).toEqual({
      type: "about:blank",
      title: "Bad Gateway",
      status: 502,
      detail: "The ERP returned data that could not be used.",
    });
    expect(await storedState(customer.id)).toEqual(before);
  });
});

describe("customer refresh access (RN-08)", () => {
  it("lets a seller refresh a customer of their own portfolio", async () => {
    // The ERP names this seller, so the customer stays in their portfolio.
    const seller = await createUser("SELLER", {
      erpSellerName: "Seller Invented",
    });
    const customer = await createCustomer(seller.id);

    const response = await refresh(seller.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body.id).toBe(customer.id);
    expect(response.body.seller.id).toBe(seller.id);
  });

  it("stores the refresh and answers 404 when the ERP moved the customer to another seller", async () => {
    const seller = await createUser("SELLER", {
      erpSellerName: "Seller Invented",
    });
    const other = await createUser("SELLER", {
      erpSellerName: "Other Seller Invented",
    });
    const customer = await createCustomer(seller.id);
    erp.customers.set(
      customer.erpId,
      erpCustomerRecord(customer.erpId, { vendedor: "Other Seller Invented" }),
    );

    const response = await refresh(seller.authorization, customer.id);

    expect(response.status).toBe(404);
    expect(problemOf(response.body as Record<string, unknown>)).toEqual(
      NOT_FOUND_PROBLEM,
    );
    const stored = await storedState(customer.id);
    expect(stored.customer.sellerId).toBe(other.id);
    expect(stored.customer.erpRefreshedAt).toEqual(new Date(NOW));
  });

  it("answers another seller's customer, an unlinked customer and an unknown ID with the card's 404 and no ERP call", async () => {
    const seller = await createUser("SELLER");
    const other = await createUser("SELLER");
    const ofOther = await createCustomer(other.id);
    const unlinked = await createCustomer(null);
    const before = await storedState(ofOther.id);

    const responses = [
      await refresh(seller.authorization, ofOther.id),
      await refresh(seller.authorization, unlinked.id),
      await refresh(
        seller.authorization,
        "3f0c2a1b-9d8e-4c7b-a6f5-e4d3c2b1a090",
      ),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(problemOf(response.body as Record<string, unknown>)).toEqual(
        NOT_FOUND_PROBLEM,
      );
    }
    expect(erp.calls).toEqual([]);
    expect(await storedState(ofOther.id)).toEqual(before);
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "lets %s refresh a customer of any portfolio",
    async (role) => {
      const user = await createUser(role);
      const seller = await createUser("SELLER");
      const customer = await createCustomer(seller.id);

      const response = await refresh(user.authorization, customer.id);

      expect(response.status).toBe(200);
      expect(response.body.erpRefreshedAt).toBe(NOW);
    },
  );

  it("answers 403 to an administrator without calling the ERP", async () => {
    const admin = await createUser("ADMIN");
    const customer = await createCustomer();

    const response = await refresh(admin.authorization, customer.id);

    expect(response.status).toBe(403);
    expect(erp.calls).toEqual([]);
  });

  it("answers 401 without a session", async () => {
    const customer = await createCustomer();

    const response = await request(app).post(
      `${CUSTOMERS}/${customer.id}/refresh`,
    );

    expect(response.status).toBe(401);
    expect(erp.calls).toEqual([]);
  });

  it("answers 400 for an ID that is not a UUID", async () => {
    const manager = await createUser("MANAGER");

    const response = await refresh(manager.authorization, "C0001");

    expect(response.status).toBe(400);
  });
});

describe("simultaneous customer refreshes", () => {
  it("reads the ERP once and answers both with the refreshed card", async () => {
    const manager = await createUser("MANAGER");
    const finance = await createUser("FINANCE");
    const customer = await createCustomer();
    erp.customers.set(
      customer.erpId,
      erpCustomerRecord(customer.erpId, { razaoSocial: "Shared refresh Ltda" }),
    );
    let release: () => void = () => undefined;
    erp.gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = refresh(manager.authorization, customer.id).then((r) => r);
    const second = refresh(finance.authorization, customer.id).then((r) => r);
    await vi.waitFor(() => {
      expect(erp.calls).toHaveLength(1);
    });
    // Gives the second request time to pass its own card read and join.
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    const responses = await Promise.all([first, second]);

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(responses.map((response) => response.body.name)).toEqual([
      "Shared refresh Ltda",
      "Shared refresh Ltda",
    ]);
    expect(
      erp.calls.filter((path) => path.startsWith("/v1/clientes/")),
    ).toHaveLength(1);
  });
});
