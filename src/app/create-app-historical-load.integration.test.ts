import { Writable } from "node:stream";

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
  loadFileSummaryData,
  loadIssueData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { Prisma } from "../shared/database/generated/client.js";
import { hashPassword } from "../shared/security/password.js";
import { createApp } from "./create-app.js";

const captured = vi.hoisted(() => ({ logs: "" }));

// Keeps the real logger and the real application wiring; only the log sink,
// an external output, is redirected to memory.
vi.mock("../shared/logging/logger.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../shared/logging/logger.js")>();
  return {
    createLogger: (environment: Parameters<typeof original.createLogger>[0]) =>
      original.createLogger(
        environment,
        new Writable({
          write(chunk, _encoding, callback) {
            captured.logs += String(chunk);
            callback();
          },
        }),
      ),
  };
});

// Invented values that exist only inside the isolated test database and app.
const PASSWORD = "historical-load-test-password";
const STATIC_TOKEN = "invented-static-admin-token-for-tests-0123456789";
const REPORT = "/api/v1/historical-load/report";
const ISSUES = "/api/v1/historical-load/issues";

const OLDER_RUN = "11111111-1111-4111-8111-111111111111";
const LATEST_RUN = "22222222-2222-4222-8222-222222222222";
const OLDER_AT = new Date("2026-12-08T21:00:00.000Z");
const LATEST_AT = new Date("2026-12-09T21:00:00.000Z");
const CUSTOMERS = "Clientes 2025.xlsx";
const ORDERS = "Pedidos 2025-2026 - Comercial.xlsx";
const RECEIVABLES = "titulos.csv";
const UNKNOWN_ID = "33333333-3333-4333-8333-333333333333";
// Stands in for personal data of a spreadsheet row.
const ROW_SENTINEL = "Mercado Sentinela Ltda";

type Role = "ADMIN" | "SELLER" | "MANAGER" | "FINANCE";

let testDatabase: TestDatabase;
let passwordHash: string;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  passwordHash = await hashPassword(PASSWORD);
});

afterAll(async () => {
  await testDatabase.stop();
});

beforeEach(async () => {
  await testDatabase.database.loadIssue.deleteMany();
  await testDatabase.database.loadFileSummary.deleteMany();
});

function erpDouble() {
  return {
    startRun: vi.fn(),
    getStatus: vi.fn(),
    listRuns: vi.fn(() => Promise.resolve([])),
    recoverInterruptedRuns: vi.fn(),
    waitForIdle: vi.fn(),
  } as unknown as ErpSyncService;
}

// The logs are silent unless a test needs to read them.
function buildApp(logLevel: "silent" | "info" = "silent") {
  return createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
      ADMIN_API_TOKEN: STATIC_TOKEN,
      LOG_LEVEL: logLevel,
    }),
    erpSyncService: erpDouble(),
  });
}

async function signIn(app: ReturnType<typeof buildApp>, role: Role) {
  const user = await testDatabase.database.user.create({
    data: userData({ role, passwordHash }),
  });
  const response = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: user.email, password: PASSWORD, client: "mobile" });
  expect(response.status).toBe(200);
  return {
    user,
    authorization: `Bearer ${response.body.accessToken as string}`,
  };
}

async function recordSummaries(
  ...summaries: Partial<Prisma.LoadFileSummaryCreateManyInput>[]
): Promise<void> {
  await testDatabase.database.loadFileSummary.createMany({
    data: summaries.map((overrides) =>
      loadFileSummaryData({
        runId: LATEST_RUN,
        createdAt: LATEST_AT,
        correctionsByType: {},
        ...overrides,
      }),
    ),
  });
}

async function recordIssue(
  overrides: Partial<Prisma.LoadIssueUncheckedCreateInput>,
) {
  return testDatabase.database.loadIssue.create({
    data: loadIssueData({
      runId: LATEST_RUN,
      sourceFile: RECEIVABLES,
      rowNumber: 415,
      problemType: "missing_customer_id",
      rawValue: "894362",
      outcome: "PENDING" as const,
      rowPayload: { id_titulo: "894362", id_cliente: null },
      ...overrides,
    }),
  });
}

// Two runs: the older one recorded the receivables with other numbers and an
// issue the latest run did not find again.
async function recordTwoRuns() {
  await recordSummaries(
    {
      runId: OLDER_RUN,
      createdAt: OLDER_AT,
      sourceFile: RECEIVABLES,
      readCount: 1,
      loadedCount: 1,
      correctedCount: 0,
      discardedCount: 0,
      pendingCount: 0,
    },
    {
      sourceFile: RECEIVABLES,
      readCount: 8_313,
      loadedCount: 8_216,
      correctedCount: 364,
      discardedCount: 43,
      pendingCount: 54,
      correctionsByType: {
        status_reconciled_from_payment_date: 358,
        reconciled_with_reversal_entry: 6,
      },
    },
    {
      sourceFile: ORDERS,
      readCount: 15_359,
      loadedCount: 15_329,
      correctedCount: 777,
      discardedCount: 30,
      pendingCount: 0,
      correctionsByType: {
        product_resolved_by_description: 361,
        customer_resolved_by_name: 428,
      },
    },
    {
      sourceFile: CUSTOMERS,
      readCount: 139,
      loadedCount: 120,
      correctedCount: 0,
      discardedCount: 16,
      pendingCount: 3,
    },
  );
  const lateRow = await recordIssue({ rowNumber: 900, rawValue: "900001" });
  const earlyRow = await recordIssue({
    rowNumber: 415,
    rawValue: "894362",
    rowPayload: {
      id_titulo: "894362",
      id_cliente: null,
      num_pedido: "40718",
      cliente: ROW_SENTINEL,
    },
  });
  const duplicate = await recordIssue({
    rowNumber: 20,
    problemType: "discarded_duplicate_after_cleaning",
    outcome: "DISCARDED",
    rawValue: "777",
  });
  const divergence = await recordIssue({
    sourceFile: CUSTOMERS,
    rowNumber: 12,
    problemType: "erp_override_credit_limit",
    outcome: "ERP_PREVAILED",
    rawValue: "C0012",
  });
  // Recorded before S3-10: no outcome and no original row.
  const older = await testDatabase.database.loadIssue.create({
    data: loadIssueData({
      runId: OLDER_RUN,
      sourceFile: RECEIVABLES,
      rowNumber: 5,
      problemType: "missing_customer_id",
      rawValue: "OLD-KEY",
    }),
  });
  return { lateRow, earlyRow, duplicate, divergence, older };
}

async function adminGets(path: string) {
  const app = buildApp();
  const { authorization } = await signIn(app, "ADMIN");
  return request(app).get(path).set("Authorization", authorization);
}

function expectUnauthorized(response: request.Response): void {
  expect(response.status).toBe(401);
  expect(response.type).toBe("application/problem+json");
  expect(response.headers["www-authenticate"]).toBe("Bearer");
}

describe("Administrators read the report of the latest run, over HTTP", () => {
  it("Report shows the numbers of the latest run, its corrections and grouped issues", async () => {
    const { lateRow, earlyRow, duplicate, divergence } = await recordTwoRuns();

    const response = await adminGets(REPORT);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      run: { runId: LATEST_RUN, recordedAt: LATEST_AT.toISOString() },
      files: [
        {
          sourceFile: CUSTOMERS,
          readCount: 139,
          loadedCount: 120,
          correctedCount: 0,
          discardedCount: 16,
          pendingCount: 3,
          correctionsByType: [],
          issueGroups: [
            {
              problemType: "erp_override_credit_limit",
              outcome: "ERP_PREVAILED",
              count: 1,
              issues: [{ id: divergence.id, rowNumber: 12, key: "C0012" }],
            },
          ],
        },
        {
          sourceFile: ORDERS,
          readCount: 15_359,
          loadedCount: 15_329,
          correctedCount: 777,
          discardedCount: 30,
          pendingCount: 0,
          correctionsByType: [
            { correctionType: "customer_resolved_by_name", count: 428 },
            { correctionType: "product_resolved_by_description", count: 361 },
          ],
          issueGroups: [],
        },
        {
          sourceFile: RECEIVABLES,
          readCount: 8_313,
          loadedCount: 8_216,
          correctedCount: 364,
          discardedCount: 43,
          pendingCount: 54,
          correctionsByType: [
            {
              correctionType: "status_reconciled_from_payment_date",
              count: 358,
            },
            { correctionType: "reconciled_with_reversal_entry", count: 6 },
          ],
          issueGroups: [
            {
              problemType: "discarded_duplicate_after_cleaning",
              outcome: "DISCARDED",
              count: 1,
              issues: [{ id: duplicate.id, rowNumber: 20, key: "777" }],
            },
            {
              problemType: "missing_customer_id",
              outcome: "PENDING",
              count: 2,
              issues: [
                { id: earlyRow.id, rowNumber: 415, key: "894362" },
                { id: lateRow.id, rowNumber: 900, key: "900001" },
              ],
            },
          ],
        },
      ],
    });
  });

  it("Issues no longer found are hidden, and the report holds no original row", async () => {
    await recordTwoRuns();

    const response = await adminGets(REPORT);

    expect(response.status).toBe(200);
    expect(response.text).not.toContain("OLD-KEY");
    expect(response.text).not.toContain(ROW_SENTINEL);
  });

  it("No run recorded yet: 200 with an empty run and no files", async () => {
    const response = await adminGets(REPORT);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ run: null, files: [] });
  });
});

describe("Administrators read one issue with its original row, over HTTP", () => {
  it("Issue detail shows the original row and the reason", async () => {
    const { earlyRow } = await recordTwoRuns();

    const response = await adminGets(`${ISSUES}/${earlyRow.id}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: earlyRow.id,
      runId: LATEST_RUN,
      sourceFile: RECEIVABLES,
      rowNumber: 415,
      problemType: "missing_customer_id",
      outcome: "PENDING",
      key: "894362",
      row: {
        id_titulo: "894362",
        id_cliente: null,
        num_pedido: "40718",
        cliente: ROW_SENTINEL,
      },
    });
    // The spreadsheet column order, which is not the alphabetical one, survives
    // the response schema and the JSON body.
    expect(Object.keys(response.body.row)).toEqual([
      "id_titulo",
      "id_cliente",
      "num_pedido",
      "cliente",
    ]);
  });

  it("Older issue without original row: 200 with an empty outcome and row", async () => {
    const { older } = await recordTwoRuns();

    const response = await adminGets(`${ISSUES}/${older.id}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: older.id,
      runId: OLDER_RUN,
      outcome: null,
      row: null,
    });
  });

  it("Unknown issue: 404 Problem Details", async () => {
    await recordTwoRuns();

    const response = await adminGets(`${ISSUES}/${UNKNOWN_ID}`);

    expect(response.status).toBe(404);
    expect(response.type).toBe("application/problem+json");
    // The issue is missing, not the route.
    expect(response.body).not.toMatchObject({
      detail: expect.stringMatching(/^Route /) as unknown,
    });
  });

  it("Malformed id: 400 Problem Details", async () => {
    const response = await adminGets(`${ISSUES}/abc`);

    expect(response.status).toBe(400);
    expect(response.type).toBe("application/problem+json");
  });
});

describe("Only administrators read the load report", () => {
  const anIssue = `${ISSUES}/${UNKNOWN_ID}`;

  it("Administrator reads the report and an issue with the web session cookie", async () => {
    const { earlyRow } = await recordTwoRuns();
    const app = buildApp();
    const user = await testDatabase.database.user.create({
      data: userData({ role: "ADMIN", passwordHash }),
    });
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: user.email, password: PASSWORD, client: "web" });
    expect(login.status).toBe(200);
    const header = login.headers["set-cookie"] as unknown;
    const cookie = Array.isArray(header) ? String(header[0]).split(";")[0] : "";

    for (const path of [REPORT, `${ISSUES}/${earlyRow.id}`]) {
      const response = await request(app)
        .get(path)
        .set("Cookie", cookie ?? "");

      expect(response.status).toBe(200);
    }
  });

  it.each([REPORT, anIssue, `${ISSUES}/abc`])(
    "Request without a valid session: no credential on %s answers 401",
    async (path) => {
      const response = await request(buildApp()).get(path);

      expectUnauthorized(response);
    },
  );

  it.each([
    ["malformed", REPORT],
    ["unknown", REPORT],
    ["ended", REPORT],
    ["expired", REPORT],
    ["expired", anIssue],
  ] as const)(
    "Request without a valid session: the %s credential on %s answers 401",
    async (kind, path) => {
      const app = buildApp();
      let authorization =
        kind === "malformed" ? "Bearer too-short" : `Bearer ${"A".repeat(43)}`;
      if (kind === "ended" || kind === "expired") {
        const session = await signIn(app, "ADMIN");
        authorization = session.authorization;
        if (kind === "ended") {
          const loggedOut = await request(app)
            .post("/api/v1/auth/logout")
            .set("Authorization", authorization);
          expect(loggedOut.status).toBe(204);
        } else {
          await testDatabase.database.session.updateMany({
            where: { userId: session.user.id },
            data: { lastUsedAt: new Date(Date.now() - 9 * 60 * 60 * 1000) },
          });
        }
      }

      const response = await request(app)
        .get(path)
        .set("Authorization", authorization);

      expectUnauthorized(response);
    },
  );

  it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
    "Other roles are forbidden: %s gets 403 and no count, issue or row",
    async (role) => {
      const { earlyRow } = await recordTwoRuns();
      const app = buildApp();
      const { authorization } = await signIn(app, role);

      const report = await request(app)
        .get(REPORT)
        .set("Authorization", authorization);
      const detail = await request(app)
        .get(`${ISSUES}/${earlyRow.id}`)
        .set("Authorization", authorization);

      for (const response of [report, detail]) {
        expect(response.status).toBe(403);
        expect(response.type).toBe("application/problem+json");
        expect(response.text).not.toContain(LATEST_RUN);
        expect(response.text).not.toContain("8313");
        expect(response.text).not.toContain("894362");
        expect(response.text).not.toContain(ROW_SENTINEL);
      }
    },
  );

  it("Access is checked before the id: MANAGER on issues/abc gets 403, not 400", async () => {
    const app = buildApp();
    const { authorization } = await signIn(app, "MANAGER");

    const response = await request(app)
      .get(`${ISSUES}/abc`)
      .set("Authorization", authorization);

    expect(response.status).toBe(403);
    expect(response.type).toBe("application/problem+json");
  });

  it("The original rows are not written to logs", async () => {
    const { earlyRow } = await recordTwoRuns();
    const app = buildApp("info");
    const { authorization } = await signIn(app, "ADMIN");
    captured.logs = "";

    const detail = await request(app)
      .get(`${ISSUES}/${earlyRow.id}`)
      .set("Authorization", authorization);
    const report = await request(app)
      .get(REPORT)
      .set("Authorization", authorization);

    // The row was really sent and both requests were logged, so the absence of
    // the row from the logs means something.
    expect(detail.status).toBe(200);
    expect(detail.text).toContain(ROW_SENTINEL);
    expect(report.status).toBe(200);
    expect(captured.logs).toContain(`${ISSUES}/${earlyRow.id}`);
    expect(captured.logs).toContain(REPORT);
    expect(captured.logs).not.toContain(ROW_SENTINEL);
    expect(captured.logs).not.toContain("num_pedido");
  });

  it.each([REPORT, anIssue])(
    "Static administrator token grants nothing on %s",
    async (path) => {
      const response = await request(buildApp())
        .get(path)
        .set("Authorization", `Bearer ${STATIC_TOKEN}`);

      expectUnauthorized(response);
    },
  );
});
