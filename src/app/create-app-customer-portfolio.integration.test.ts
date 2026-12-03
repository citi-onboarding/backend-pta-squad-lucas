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

import { customerData, userData } from "../../tests/support/data-factories.js";
import { rejectSellerLinkChanges } from "../../tests/support/seller-link-failure.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import { lockCustomerPortfolio } from "../shared/database/customer-portfolio.js";
import { createOpenApiDocument } from "../shared/http/openapi.js";
import { createApp } from "./create-app.js";

const SELLER_NAME = "Ana Souza ";
// Past any acceptable lock wait and before the web client's 10-second budget.
const FALLBACK_RELEASE_MS = 5_800;

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;
let token: string;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  const { database } = testDatabase;
  await database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers" CASCADE',
  );
  const admin = await database.user.create({
    data: userData({ role: "ADMIN" as const }),
  });
  token = randomBytes(32).toString("base64url");
  await database.session.create({
    data: {
      userId: admin.id,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
      lastUsedAt: new Date(),
    },
  });
  app = createApp({
    database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    // The ERP service is an external boundary and is never called here.
    erpSyncService: { startRun: vi.fn() } as unknown as ErpSyncService,
  });
});

function importCustomer(erpSellerName: string | null) {
  return testDatabase.database.customer.create({
    data: customerData({ erpSellerName }),
  });
}

function registerSeller(overrides: Record<string, string> = {}) {
  return request(app)
    .post("/api/v1/users")
    .set("Authorization", `Bearer ${token}`)
    .send({
      name: "Ana Souza",
      email: "ana@distrilux.com.br",
      role: "SELLER",
      erpSellerName: SELLER_NAME,
      ...overrides,
    });
}

async function storedCustomers() {
  const customers = await testDatabase.database.customer.findMany({
    orderBy: { erpId: "asc" },
    select: { id: true, erpSellerName: true, sellerId: true },
  });
  return new Map(customers.map((customer) => [customer.id, customer]));
}

// Stands for the write window of a synchronization: a real transaction that
// takes the real portfolio lock, optionally imports a customer, and stays open
// until released.
async function holdPortfolioLock(importedSellerName?: string) {
  let locked: () => void = () => undefined;
  let release: () => void = () => undefined;
  const acquired = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const committed = testDatabase.database.$transaction(
    async (transaction) => {
      await lockCustomerPortfolio(transaction);
      const imported =
        importedSellerName === undefined
          ? null
          : await transaction.customer.create({
              data: customerData({ erpSellerName: importedSellerName }),
            });
      locked();
      await released;
      return imported;
    },
    { timeout: 30_000 },
  );
  // A failure before the lock is taken surfaces here instead of hanging.
  await Promise.race([acquired, committed]);
  return { release, committed };
}

async function waitUntilBlockedOnLock() {
  await vi.waitFor(
    async () => {
      const rows = await testDatabase.database.$queryRaw<{ blocked: number }[]>`
        SELECT count(*)::int AS blocked FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      expect(rows[0]?.blocked).toBeGreaterThan(0);
    },
    { timeout: 1_500, interval: 20 },
  );
}

async function expectNoRegistration() {
  const { database } = testDatabase;
  expect(
    await database.user.count({ where: { email: "ana@distrilux.com.br" } }),
  ).toBe(0);
  expect(await database.userInvitation.count()).toBe(0);
}

describe("customer portfolio when a seller is registered, with PostgreSQL", () => {
  it("links the already imported customers with the exact ERP name and keeps the invitation response", async () => {
    const first = await importCustomer(SELLER_NAME);
    const second = await importCustomer(SELLER_NAME);
    const withoutTrailingSpace = await importCustomer("Ana Souza");
    const otherCase = await importCustomer("ana souza ");
    const missingName = await importCustomer(null);
    const blankName = await importCustomer("   ");

    const response = await registerSeller();

    expect(response.status).toBe(201);
    expect(response.body.invitation.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(response.body.user).toMatchObject({
      erpSellerName: SELLER_NAME,
      status: "INVITED",
    });
    const sellerId: string = response.body.user.id;
    const customers = await storedCustomers();
    expect(customers.get(first.id)?.sellerId).toBe(sellerId);
    expect(customers.get(second.id)?.sellerId).toBe(sellerId);
    // Only the exact text matches; every other customer stays outside the
    // portfolio and keeps the ERP value it was imported with.
    for (const unmatched of [
      [withoutTrailingSpace, "Ana Souza"],
      [otherCase, "ana souza "],
      [missingName, null],
      [blankName, "   "],
    ] as const) {
      expect(customers.get(unmatched[0].id)).toMatchObject({
        sellerId: null,
        erpSellerName: unmatched[1],
      });
    }
    expect(
      await testDatabase.database.userInvitation.count({
        where: { userId: sellerId, usedAt: null },
      }),
    ).toBe(1);
  });

  it("stores no account, invitation or link when the links cannot be saved", async () => {
    const customer = await importCustomer(SELLER_NAME);
    const restore = await rejectSellerLinkChanges(testDatabase.database);

    try {
      const response = await registerSeller();

      expect(response.status).toBe(500);
    } finally {
      await restore();
    }
    expect(
      await testDatabase.database.user.count({
        where: { email: "ana@distrilux.com.br" },
      }),
    ).toBe(0);
    expect(await testDatabase.database.userInvitation.count()).toBe(0);
    expect((await storedCustomers()).get(customer.id)?.sellerId).toBeNull();
  });

  it("reports the existing conflict and links nothing when the email is taken", async () => {
    const customer = await importCustomer(SELLER_NAME);
    await testDatabase.database.user.create({
      data: userData({ email: "ana@distrilux.com.br" }),
    });

    const response = await registerSeller();

    expect(response.status).toBe(409);
    expect(response.body.conflictField).toBe("email");
    expect(await testDatabase.database.userInvitation.count()).toBe(0);
    expect((await storedCustomers()).get(customer.id)?.sellerId).toBeNull();
  });

  it("registers after a short wait and links the customer imported meanwhile", async () => {
    const existing = await importCustomer(SELLER_NAME);
    const holder = await holdPortfolioLock(SELLER_NAME);

    try {
      // Supertest only sends the request once it is subscribed to.
      const pending = registerSeller().then((response) => response);
      // The blocked registration itself decides when the lock is released.
      await waitUntilBlockedOnLock();
      holder.release();
      const response = await pending;
      const imported = await holder.committed;

      expect(response.status).toBe(201);
      expect(response.body.invitation.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const customers = await storedCustomers();
      expect(customers.get(existing.id)?.sellerId).toBe(response.body.user.id);
      expect(customers.get(imported?.id ?? "")?.sellerId).toBe(
        response.body.user.id,
      );
    } finally {
      holder.release();
      await holder.committed;
    }
  });

  it("answers a retryable 503 under sustained contention, saves nothing and succeeds on retry", async () => {
    const customer = await importCustomer(SELLER_NAME);
    const holder = await holdPortfolioLock();
    let fallbackReleased = false;
    // Only a safeguard: an unbounded wait ends here instead of hanging.
    const fallback = setTimeout(() => {
      fallbackReleased = true;
      holder.release();
    }, FALLBACK_RELEASE_MS);

    try {
      const response = await registerSeller();

      expect(response.status).toBe(503);
      // The answer came while the lock was still held.
      expect(fallbackReleased).toBe(false);
      expect(response.headers["content-type"]).toMatch(
        /^application\/problem\+json/,
      );
      expect(response.body).toMatchObject({
        status: 503,
        title: expect.any(String),
        instance: "/api/v1/users",
      });
      expect(response.body.detail).toMatch(/portfolio/i);
      expect(response.body.detail).toMatch(/retry|try again/i);
      expect(response.text).not.toMatch(/55P03|P2028|prisma|ana@|Ana Souza/i);
      await expectNoRegistration();
      expect((await storedCustomers()).get(customer.id)?.sellerId).toBeNull();
    } finally {
      clearTimeout(fallback);
      holder.release();
      await holder.committed;
    }

    const retry = await registerSeller();

    expect(retry.status).toBe(201);
    expect((await storedCustomers()).get(customer.id)?.sellerId).toBe(
      retry.body.user.id,
    );
  });

  it("documents the temporary contention response of user registration", () => {
    const response = createOpenApiDocument().paths?.["/api/v1/users"]?.post
      ?.responses?.["503"] as
      { content?: Record<string, { schema?: unknown }> } | undefined;

    const content = response?.content?.["application/problem+json"];
    expect(content?.schema).toBeDefined();
  });
});
