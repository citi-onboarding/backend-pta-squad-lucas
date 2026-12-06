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
  contractData,
  customerData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { Role } from "../shared/database/generated/enums.js";
import { hashPassword } from "../shared/security/password.js";
import { createApp } from "./create-app.js";

// Invented values that exist only inside the isolated test database and app.
const NOW = new Date("2026-11-22T12:00:00.000Z");
const PATH = "/api/v1/contracts";

let testDatabase: TestDatabase;
let passwordHash: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  passwordHash = await hashPassword("contracts-access-test-password");
  // The ERP service is an external boundary and is never called here.
  const erpSyncService = {
    startRun: vi.fn(),
    getStatus: vi.fn(),
    listRuns: vi.fn(),
    recoverInterruptedRuns: vi.fn(),
    waitForIdle: vi.fn(),
  } as unknown as ErpSyncService;
  // Only Date is faked: database and HTTP timers stay real.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  app = createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    erpSyncService,
    now: () => new Date(),
  });
});

afterAll(async () => {
  vi.useRealTimers();
  await testDatabase?.stop();
});

beforeEach(async () => {
  vi.setSystemTime(NOW);
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers" CASCADE',
  );
});

// A session row inserted directly is always fresh at the controlled instant.
async function tokenFor(role: Role): Promise<string> {
  const user = await testDatabase.database.user.create({
    data: userData({ role, passwordHash }),
  });
  const token = randomBytes(32).toString("base64url");
  await testDatabase.database.session.create({
    data: {
      userId: user.id,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
      lastUsedAt: new Date(),
    },
  });
  return token;
}

describe("GET /api/v1/contracts access", () => {
  it("refuses a request without a session with 401", async () => {
    const response = await request(app).get(PATH);

    expect(response.status).toBe(401);
    expect(response.type).toBe("application/problem+json");
    expect(response.headers["www-authenticate"]).toBe("Bearer");
  });

  it.each(["SELLER", "FINANCE", "ADMIN"] as const)(
    "forbids the role %s with 403",
    async (role) => {
      const token = await tokenFor(role);

      const response = await request(app)
        .get(PATH)
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
      expect(response.type).toBe("application/problem+json");
      expect(response.body).toMatchObject({ title: "Forbidden" });
    },
  );

  it("answers 200 with the contract list for a MANAGER", async () => {
    const token = await tokenFor("MANAGER");

    const response = await request(app)
      .get(PATH)
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });
});

describe("POST /api/v1/contracts with real sessions", () => {
  async function ipojuca() {
    return testDatabase.database.customer.create({
      data: customerData({ erpId: "C0093", name: "Construções Ipojuca S.A." }),
    });
  }

  function body(customerId: string, overrides: Record<string, unknown> = {}) {
    return {
      number: "CF-2025-019",
      customerId,
      startDate: "2025-12-10",
      endDate: "2026-12-09",
      noticeDays: 15,
      autoRenew: false,
      hasAmendment: false,
      paymentTerms: "Boleto em 28 dias",
      minVolumeCents: 3_500_000,
      ...overrides,
    };
  }

  it("refuses a request without a session with 401 and stores nothing", async () => {
    const customer = await ipojuca();

    const response = await request(app).post(PATH).send(body(customer.id));

    expect(response.status).toBe(401);
    expect(await testDatabase.database.contract.count()).toBe(0);
  });

  it.each(["SELLER", "FINANCE", "ADMIN"] as const)(
    "forbids the role %s with 403, even with an invalid body, and stores nothing",
    async (role) => {
      const customer = await ipojuca();
      const token = await tokenFor(role);

      for (const payload of [body(customer.id), { number: 42 }]) {
        const response = await request(app)
          .post(PATH)
          .set("Authorization", `Bearer ${token}`)
          .send(payload);

        expect(response.status).toBe(403);
        expect(response.type).toBe("application/problem+json");
      }
      expect(await testDatabase.database.contract.count()).toBe(0);
    },
  );

  it("registers the contract for a MANAGER, stores UTC-midnight days, and lists it with its status", async () => {
    const customer = await ipojuca();
    const token = await tokenFor("MANAGER");

    const response = await request(app)
      .post(PATH)
      .set("Authorization", `Bearer ${token}`)
      .send(body(customer.id));

    const expected = {
      id: expect.any(String) as unknown,
      number: "CF-2025-019",
      customer: { code: "C0093", name: "Construções Ipojuca S.A." },
      endDate: "2026-12-09",
      noticeDays: 15,
      noticeDeadline: "2026-11-24",
      autoRenew: false,
      hasAmendment: false,
      status: { kind: "NOTIFY_BY" },
      daysUntilDeadline: 2,
    };
    expect(response.status).toBe(201);
    expect(response.body).toEqual(expected);
    const stored = await testDatabase.database.contract.findUniqueOrThrow({
      where: { number: "CF-2025-019" },
    });
    expect(stored.startDate.toISOString()).toBe("2025-12-10T00:00:00.000Z");
    expect(stored.endDate.toISOString()).toBe("2026-12-09T00:00:00.000Z");
    expect(stored.file).toBeNull();
    const list = await request(app)
      .get(PATH)
      .set("Authorization", `Bearer ${token}`);
    expect(list.body).toEqual([expected]);
  });

  it("answers 400 for an invalid body and stores nothing", async () => {
    const customer = await ipojuca();
    const token = await tokenFor("MANAGER");

    const response = await request(app)
      .post(PATH)
      .set("Authorization", `Bearer ${token}`)
      .send(body(customer.id, { endDate: "2025-12-09", extra: true }));

    expect(response.status).toBe(400);
    expect(await testDatabase.database.contract.count()).toBe(0);
  });

  it("answers 404 for an unknown customer", async () => {
    const token = await tokenFor("MANAGER");

    const response = await request(app)
      .post(PATH)
      .set("Authorization", `Bearer ${token}`)
      .send(body("4f9d5c1e-2b7a-4c3e-9a51-0d6f1e2a3b4c"));

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ detail: "Customer not found." });
  });

  it("answers 409 for a number already stored, also with surrounding spaces", async () => {
    const customer = await ipojuca();
    await testDatabase.database.contract.create({
      data: contractData({ customerId: customer.id, number: "CF-2025-019" }),
    });
    const token = await tokenFor("MANAGER");

    for (const number of ["CF-2025-019", " CF-2025-019 "]) {
      const response = await request(app)
        .post(PATH)
        .set("Authorization", `Bearer ${token}`)
        .send(body(customer.id, { number }));

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        detail: "A contract with this number already exists.",
      });
    }
    expect(await testDatabase.database.contract.count()).toBe(1);
  });

  it("lets only one of two simultaneous saves of the same number succeed", async () => {
    const customer = await ipojuca();
    const [first, second] = [
      await tokenFor("MANAGER"),
      await tokenFor("MANAGER"),
    ];

    const responses = await Promise.all(
      [first, second].map((token) =>
        request(app)
          .post(PATH)
          .set("Authorization", `Bearer ${token}`)
          .send(body(customer.id)),
      ),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    expect(await testDatabase.database.contract.count()).toBe(1);
  });
});
