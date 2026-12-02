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
import { createApp } from "./create-app.js";

const SELLER_NAME = "Ana Souza ";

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
});
