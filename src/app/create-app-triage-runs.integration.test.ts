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
import type {
  AgentModelClient,
  ModelResponse,
} from "../modules/triage/triage.agent.js";
import type { Prisma } from "../shared/database/generated/client.js";
import { hashPassword } from "../shared/security/password.js";
import { createApp } from "./create-app.js";

// Invented values that exist only inside the isolated test database and app.
const PASSWORD = "triage-runs-test-password";
const STATIC_TOKEN = "invented-static-admin-token-for-tests-0123456789";
const KEY_SENTINEL = "sk-ant-INVENTED-KEY-FOR-TESTS";
const RUNS = "/api/v1/triage/runs";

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
  await testDatabase.database.agentRun.deleteMany();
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

function buildApp(model?: AgentModelClient) {
  return createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
      ADMIN_API_TOKEN: STATIC_TOKEN,
      ...(model
        ? { ANTHROPIC_API_KEY: KEY_SENTINEL, ANTHROPIC_MODEL: "test-model" }
        : {}),
    }),
    erpSyncService: erpDouble(),
    ...(model ? { triageModel: model } : {}),
  });
}

async function newUser(role: Role) {
  return testDatabase.database.user.create({
    data: userData({ role, passwordHash }),
  });
}

async function signIn(app: ReturnType<typeof buildApp>, role: Role) {
  const user = await newUser(role);
  const response = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: user.email, password: PASSWORD, client: "mobile" });
  expect(response.status).toBe(200);
  return {
    user,
    authorization: `Bearer ${response.body.accessToken as string}`,
  };
}

// A time of one fixed day, in UTC.
function at(time: string): Date {
  return new Date(`2026-12-08T${time}:00.000Z`);
}

// Runs are arranged directly in the database, so this file does not depend on
// how a triage writes them.
async function seedRuns(
  ...runs: Partial<Prisma.AgentRunCreateManyInput>[]
): Promise<void> {
  await testDatabase.database.agentRun.createMany({
    data: runs.map((overrides) => ({
      startedAt: at("10:00"),
      documentType: "order" as const,
      result: "success" as const,
      toolsCalled: [],
      toolsRefused: [],
      durationMs: 1_000,
      inputTokens: 100,
      outputTokens: 10,
      estimatedCostMicrocents: null,
      ...overrides,
    })),
  });
}

function runId(index: number): string {
  return `run-${String(index).padStart(3, "0")}`;
}

// One run per minute: the higher the number, the newer the run.
function seedNumberedRuns(total: number): Promise<void> {
  return seedRuns(
    ...Array.from({ length: total }, (_, index) => ({
      id: runId(index),
      startedAt: new Date(at("00:00").getTime() + index * 60_000),
    })),
  );
}

function newestIds(total: number, count: number): string[] {
  return Array.from({ length: count }, (_, index) => runId(total - 1 - index));
}

async function adminReads(query = "") {
  const app = buildApp();
  const { authorization } = await signIn(app, "ADMIN");
  return request(app)
    .get(`${RUNS}${query}`)
    .set("Authorization", authorization);
}

function idsOf(response: request.Response): string[] {
  return (response.body as { runs: { id: string }[] }).runs.map(({ id }) => id);
}

function expectUnauthorized(response: request.Response): void {
  expect(response.status).toBe(401);
  expect(response.type).toBe("application/problem+json");
  expect(response.headers["www-authenticate"]).toBe("Bearer");
}

describe("Only administrators read the run history", () => {
  it("Administrator reads the history: 200 with the recorded runs", async () => {
    await seedRuns({ id: "only-run" });

    const response = await adminReads();

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["only-run"]);
  });

  it("Administrator reads the history with the web session cookie", async () => {
    const app = buildApp();
    const user = await newUser("ADMIN");
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: user.email, password: PASSWORD, client: "web" });
    expect(login.status).toBe(200);
    const header = login.headers["set-cookie"] as unknown;
    const cookie = Array.isArray(header) ? String(header[0]).split(";")[0] : "";
    expect(cookie).toContain("__Host-session=");

    const response = await request(app)
      .get(RUNS)
      .set("Cookie", cookie ?? "");

    expect(response.status).toBe(200);
  });

  it("Request without a valid session: no credential answers 401", async () => {
    const response = await request(buildApp()).get(RUNS);

    expectUnauthorized(response);
  });

  it.each(["malformed", "unknown", "ended", "expired"] as const)(
    "Request without a valid session: the %s credential answers 401",
    async (kind) => {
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
        .get(RUNS)
        .set("Authorization", authorization);

      expectUnauthorized(response);
    },
  );

  it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
    "Other roles are forbidden: %s gets 403 and no run",
    async (role) => {
      await seedRuns({ id: "hidden-run" });
      const app = buildApp();
      const { authorization } = await signIn(app, role);

      const response = await request(app)
        .get(RUNS)
        .set("Authorization", authorization);

      expect(response.status).toBe(403);
      expect(response.type).toBe("application/problem+json");
      expect(response.text).not.toContain("hidden-run");
    },
  );

  it("Static administrator token grants nothing", async () => {
    const response = await request(buildApp())
      .get(RUNS)
      .set("Authorization", `Bearer ${STATIC_TOKEN}`);

    expectUnauthorized(response);
  });

  it("Access is checked before the query: a SELLER with limit=abc gets 403, not 400", async () => {
    const app = buildApp();
    const { authorization } = await signIn(app, "SELLER");

    const response = await request(app)
      .get(`${RUNS}?limit=abc`)
      .set("Authorization", authorization);

    expect(response.status).toBe(403);
  });

  it("Access is checked before the query: no session with limit=abc gets 401, not 400", async () => {
    const response = await request(buildApp()).get(`${RUNS}?limit=abc`);

    expectUnauthorized(response);
  });
});

describe("Run history content, order, and limit", () => {
  it("Newest first", async () => {
    // The identifiers do not follow the start times, in either direction.
    await seedRuns(
      { id: "a", startedAt: at("10:00") },
      { id: "b", startedAt: at("10:05") },
      { id: "c", startedAt: at("10:02") },
    );

    const response = await adminReads();

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["b", "c", "a"]);
  });

  it("orders runs with the same start time by identifier, descending", async () => {
    await seedRuns({ id: "a" }, { id: "c" }, { id: "b" });

    const response = await adminReads();

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["c", "b", "a"]);
  });

  it("Default limit: the 50 newest of 60 runs", async () => {
    await seedNumberedRuns(60);

    const response = await adminReads();

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(newestIds(60, 50));
  });

  it("Limit applies", async () => {
    await seedNumberedRuns(3);

    const response = await adminReads("?limit=2");

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(newestIds(3, 2));
  });

  it.each([1, 100])("accepts limit=%i, an end of the range", async (limit) => {
    await seedNumberedRuns(101);

    const response = await adminReads(`?limit=${String(limit)}`);

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(newestIds(101, limit));
  });

  it.each(["0", "101", "abc", "-1", "1.5"])(
    "Invalid limit: limit=%s answers 400",
    async (limit) => {
      const response = await adminReads(`?limit=${limit}`);

      expect(response.status).toBe(400);
      expect(response.type).toBe("application/problem+json");
    },
  );

  it("Empty history: a null average and an empty list", async () => {
    const response = await adminReads();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      averageCostPerDocumentMicrocents: null,
      runs: [],
    });
  });

  it("Run fields are shown: exactly the published fields, with the average first", async () => {
    await seedRuns(
      {
        id: "contract-run",
        startedAt: at("10:05"),
        documentType: "contract",
        toolsCalled: ["find_customer"],
        toolsRefused: ["drop_all"],
        durationMs: 2_000,
        steps: 2,
        documentSha256: "b".repeat(64),
        inputTokens: 3_700,
        outputTokens: 450,
        estimatedCostMicrocents: 1_785_000,
      },
      {
        id: "failed-run",
        startedAt: at("10:00"),
        documentType: null,
        result: "timeout",
        durationMs: 60_000,
        inputTokens: 0,
        outputTokens: 0,
      },
    );

    const response = await adminReads();

    expect(response.status).toBe(200);
    expect(Object.keys(response.body as object)).toEqual([
      "averageCostPerDocumentMicrocents",
      "runs",
    ]);
    expect((response.body as { runs: unknown[] }).runs).toEqual([
      {
        id: "contract-run",
        startedAt: "2026-12-08T10:05:00.000Z",
        documentType: "contract",
        result: "success",
        toolsCalled: ["find_customer"],
        toolsRefused: ["drop_all"],
        durationMs: 2_000,
        steps: 2,
        documentSha256: "b".repeat(64),
        inputTokens: 3_700,
        outputTokens: 450,
        estimatedCostMicrocents: 1_785_000,
      },
      {
        id: "failed-run",
        startedAt: "2026-12-08T10:00:00.000Z",
        documentType: null,
        result: "timeout",
        toolsCalled: [],
        toolsRefused: [],
        durationMs: 60_000,
        steps: 0,
        documentSha256: null,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostMicrocents: null,
      },
    ]);
  });
});

describe("Average cost per document", () => {
  async function averageOf(costs: (number | null)[], query = "") {
    await seedRuns(
      ...costs.map((estimatedCostMicrocents, index) => ({
        startedAt: new Date(at("10:00").getTime() + index * 60_000),
        estimatedCostMicrocents,
      })),
    );
    const response = await adminReads(query);
    expect(response.status).toBe(200);
    return response.body as {
      averageCostPerDocumentMicrocents: number | null;
      runs: unknown[];
    };
  }

  it("Average of runs with a cost", async () => {
    const body = await averageOf([1_000_000, 2_000_000, 3_000_001]);

    expect(body.averageCostPerDocumentMicrocents).toBe(2_000_000);
  });

  it("rounds a half up", async () => {
    // 2.5: rounding half to even would answer 2.
    const body = await averageOf([2, 3]);

    expect(body.averageCostPerDocumentMicrocents).toBe(3);
  });

  it("Runs without a cost are ignored", async () => {
    const body = await averageOf([1_000_000, 2_000_000, null]);

    expect(body.averageCostPerDocumentMicrocents).toBe(1_500_000);
  });

  it("counts a cost of zero", async () => {
    const body = await averageOf([0, 2_000_000]);

    expect(body.averageCostPerDocumentMicrocents).toBe(1_000_000);
  });

  it("counts every run that has a cost, whatever its result", async () => {
    const results = [
      "success",
      "unreadable_pdf",
      "timeout",
      "invalid_answer",
      "turns_exhausted",
      "provider_error",
      "internal_error",
    ] as const;
    await seedRuns(
      ...results.map((result, index) => ({
        result,
        documentType: result === "success" ? ("order" as const) : null,
        estimatedCostMicrocents: (index + 1) * 1_000_000,
      })),
    );

    const response = await adminReads();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      averageCostPerDocumentMicrocents: 4_000_000,
    });
  });

  it("Average is not limited by the page", async () => {
    // The newest run alone would give 9,000,000.
    const body = await averageOf([1_000_000, 2_000_000, 9_000_000], "?limit=1");

    expect(body.runs).toHaveLength(1);
    expect(body.averageCostPerDocumentMicrocents).toBe(4_000_000);
  });

  it("No run has a cost: the average is null", async () => {
    const body = await averageOf([null, null]);

    expect(body.runs).toHaveLength(2);
    expect(body.averageCostPerDocumentMicrocents).toBeNull();
  });
});

describe("the run history holds nothing read from a document", () => {
  it("shows no document text, CNPJ, customer name, tool argument, or requester after a real triage", async () => {
    const text = "SENTINEL-PEDIDO-CONFIDENCIAL-4471";
    const argument = "SENTINEL-TOOL-ARGUMENT-9920";
    const pdf = Buffer.from(`%PDF-1.4\n${text}\n%%EOF`);
    const customer = await testDatabase.database.customer.create({
      data: customerData({
        name: "Mercado Sentinela Ltda",
        cnpj: "12345678000195",
      }),
    });
    const replies: ModelResponse[] = [
      {
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "find_customer",
            input: { cnpj: customer.cnpj, name: customer.name },
          },
          {
            type: "tool_use",
            id: "t2",
            name: "export_document",
            input: { content: argument },
          },
        ],
      },
      {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              classification: "order",
              reason: text,
              cnpjs: [customer.cnpj],
              customerName: customer.name,
              notes: [text],
              order: { lines: [] },
            }),
          },
        ],
      },
    ];
    const app = buildApp({
      createMessage: () => {
        const reply = replies.shift();
        return reply
          ? Promise.resolve(reply)
          : Promise.reject(new Error("No more replies."));
      },
    });
    const requester = await signIn(app, "MANAGER");
    const triage = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", requester.authorization)
      .attach("file", pdf, {
        filename: "pedido-sentinela.pdf",
        contentType: "application/pdf",
      });
    expect(triage.status).toBe(200);
    const admin = await signIn(app, "ADMIN");

    const response = await request(app)
      .get(RUNS)
      .set("Authorization", admin.authorization);

    // The run is there, so what follows is not true of an empty answer.
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      runs: [
        {
          toolsCalled: ["find_customer"],
          toolsRefused: ["export_document"],
        },
      ],
    });
    for (const secret of [
      text,
      argument,
      pdf.toString("base64"),
      customer.name,
      customer.cnpj,
      "12.345.678/0001-95",
      customer.id,
      requester.user.id,
      requester.user.email,
      "pedido-sentinela",
    ]) {
      expect(response.text).not.toContain(secret);
    }
  });
});
