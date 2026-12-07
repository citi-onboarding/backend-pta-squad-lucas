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

import { userData } from "../../tests/support/data-factories.js";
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
