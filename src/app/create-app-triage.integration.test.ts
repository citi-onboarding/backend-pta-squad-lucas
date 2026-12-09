import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";

import type { Express } from "express";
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
  productData,
  receivableData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import {
  ProviderFailedError,
  type AgentModelClient,
  type ModelRequest,
  type ModelResponse,
} from "../modules/triage/triage.agent.js";
import { parseEnvironment } from "../shared/config/env.js";
import { hashPassword } from "../shared/security/password.js";
import { createApp } from "./create-app.js";

// Invented values that exist only inside the isolated test database and app.
const PASSWORD = "triage-test-password";
const STATIC_TOKEN = "invented-static-admin-token-for-tests-0123456789";
const KEY_SENTINEL = "sk-ant-INVENTED-KEY-FOR-TESTS";
const CUSTOMER_CNPJ = "12345678000195";
const MIB = 1024 * 1024;
const validPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");

function erpDouble() {
  return {
    startRun: vi.fn(),
    getStatus: vi.fn(),
    listRuns: vi.fn(() => Promise.resolve([])),
    recoverInterruptedRuns: vi.fn(),
    waitForIdle: vi.fn(),
  } as unknown as ErpSyncService;
}

function contractReading(cnpj: string | null) {
  return {
    number: null,
    customerName: null,
    customerCnpj: cnpj,
    signingDate: null,
    start: null,
    end: null,
    term: null,
    noticePeriod: null,
    paymentTerms: null,
    minMonthlyVolume: null,
    renewal: null,
    statesAutomaticRenewal: false,
    amendments: [],
  };
}

function answer(
  cnpjs: string[] = ["12.345.678/0001-95"],
  customerName: string | null = null,
  lines: object[] = [],
  classification: "order" | "contract" | "other" = "order",
): ModelResponse {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          classification,
          reason: "Purchase order.",
          cnpjs,
          customerName,
          notes: [],
          order: { lines },
          // A contract answer must carry its reading since S3-04.
          ...(classification === "contract"
            ? { contract: contractReading(cnpjs[0] ?? null) }
            : {}),
        }),
      },
    ],
  };
}

let testDatabase: TestDatabase;
let passwordHash: string;
let model: AgentModelClient & { createMessage: ReturnType<typeof vi.fn> };

function newModel(
  behaviour: () => Promise<ModelResponse> = () => Promise.resolve(answer()),
) {
  model = { createMessage: vi.fn(behaviour) };
  return model;
}

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  passwordHash = await hashPassword(PASSWORD);
});

afterAll(async () => {
  await testDatabase.stop();
});

// An app with a simulated model, and one with no model configured at all.
function buildApp(withModel: boolean) {
  return createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
      ADMIN_API_TOKEN: STATIC_TOKEN,
      ...(withModel
        ? { ANTHROPIC_API_KEY: KEY_SENTINEL, ANTHROPIC_MODEL: "test-model" }
        : {}),
    }),
    erpSyncService: erpDouble(),
    ...(withModel ? { triageModel: model } : {}),
  });
}

async function signIn(
  app: ReturnType<typeof buildApp>,
  role: "ADMIN" | "SELLER" | "MANAGER" | "FINANCE",
) {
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

// Sends a large multipart upload, with the given headers and no credentials of
// its own. The server answers 401 before reading the body and may close the
// connection while the client is still writing, so a write error after the
// answer arrived is expected and ignored. Only a failure before any answer is
// reported.
async function postLargeUpload(
  app: Express,
  bytes: number,
  headers: Record<string, string> = {},
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
}> {
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const boundary = "----triage-test-boundary";
    const head = Buffer.from(
      `--${boundary}
Content-Disposition: form-data; name="file"; filename="huge.pdf"
Content-Type: application/pdf

`,
    );
    const tail = Buffer.from(`
--${boundary}--
`);
    return await new Promise((resolve, reject) => {
      let answered = false;
      const outgoing = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path: "/api/v1/triage",
          method: "POST",
          headers: {
            ...headers,
            "content-type": `multipart/form-data; boundary=${boundary}`,
            "content-length": head.length + bytes + tail.length,
          },
        },
        (incoming) => {
          answered = true;
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
          });
          incoming.resume();
          outgoing.destroy();
        },
      );
      outgoing.on("error", (error) => {
        if (!answered) {
          reject(error);
        }
      });
      outgoing.write(head);
      outgoing.write(Buffer.alloc(bytes, "x"));
      outgoing.end(tail);
    });
  } finally {
    await new Promise<void>((done) =>
      server.close(() => {
        done();
      }),
    );
  }
}

async function snapshot() {
  const { database } = testDatabase;
  return {
    unread: await database.unreadDocument.count(),
    customers: await database.customer.count(),
    receivables: await database.receivable.count(),
    products: await database.product.count(),
    contracts: await database.contract.count(),
    orders: await database.order.count(),
    users: await database.user.count(),
  };
}

describe("POST /api/v1/triage with the real session guard and database", () => {
  it("answers 401 without a session before looking at the upload", async () => {
    newModel();
    const app = buildApp(true);
    const before = await snapshot();

    const response = await postLargeUpload(app, 11 * MIB);

    expect(response.status).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(model.createMessage).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
  });

  it.each(["SELLER", "MANAGER"] as const)(
    "answers 200 for the role %s",
    async (role) => {
      newModel();
      const app = buildApp(true);
      const { authorization } = await signIn(app, role);

      const response = await request(app)
        .post("/api/v1/triage")
        .set("Authorization", authorization)
        .attach("file", validPdf, "order.pdf");

      expect(response.status).toBe(200);
      expect(model.createMessage).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["ADMIN", "FINANCE"] as const)(
    "answers 403 for the role %s, without calling the model or writing anything",
    async (role) => {
      newModel();
      const app = buildApp(true);
      const { authorization } = await signIn(app, role);
      const before = await snapshot();
      const post = () =>
        request(app).post("/api/v1/triage").set("Authorization", authorization);

      // A readable PDF would reach the model; any other file would be recorded.
      const readable = await post().attach("file", validPdf, "order.pdf");
      const unreadable = await post().attach(
        "file",
        Buffer.from("plain text"),
        "note.txt",
      );

      expect([readable.status, unreadable.status]).toEqual([403, 403]);
      expect(model.createMessage).not.toHaveBeenCalled();
      expect(await snapshot()).toEqual(before);
    },
  );

  it("answers 401 to the static administrator token", async () => {
    newModel();
    const app = buildApp(true);
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", `Bearer ${STATIC_TOKEN}`)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(401);
    expect(model.createMessage).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
  });

  // The five kinds of session credential that the spec refuses. A missing
  // credential is the first test of this file.
  async function sessionCredential(
    app: Express,
    kind: "malformed" | "unknown" | "ended" | "expired",
  ): Promise<string> {
    if (kind === "malformed") {
      return "Bearer too-short";
    }
    if (kind === "unknown") {
      return `Bearer ${"A".repeat(43)}`;
    }
    const { user, authorization } = await signIn(app, "MANAGER");
    if (kind === "ended") {
      const loggedOut = await request(app)
        .post("/api/v1/auth/logout")
        .set("Authorization", authorization);
      expect(loggedOut.status).toBe(204);
    } else {
      await testDatabase.database.session.updateMany({
        where: { userId: user.id },
        data: { lastUsedAt: new Date(Date.now() - 9 * 60 * 60 * 1000) },
      });
    }
    return authorization;
  }

  it.each(["malformed", "unknown", "ended", "expired"] as const)(
    "answers 401 to a %s credential before looking at the upload",
    async (kind) => {
      newModel();
      const app = buildApp(true);
      const authorization = await sessionCredential(app, kind);
      const before = await snapshot();

      const response = await postLargeUpload(app, 11 * MIB, { authorization });

      expect(response.status).toBe(401);
      expect(response.headers["www-authenticate"]).toBe("Bearer");
      expect(model.createMessage).not.toHaveBeenCalled();
      expect(await snapshot()).toEqual(before);
    },
  );

  it.each(["malformed", "unknown", "ended", "expired"] as const)(
    "answers 401 with a Problem Details body to a %s credential and a readable PDF",
    async (kind) => {
      newModel();
      const app = buildApp(true);
      const authorization = await sessionCredential(app, kind);
      const before = await snapshot();

      const response = await request(app)
        .post("/api/v1/triage")
        .set("Authorization", authorization)
        .attach("file", validPdf, "order.pdf");

      expect(response.status).toBe(401);
      expect(response.type).toBe("application/problem+json");
      expect(response.headers["www-authenticate"]).toBe("Bearer");
      expect(model.createMessage).not.toHaveBeenCalled();
      expect(await snapshot()).toEqual(before);
    },
  );

  it("refuses an extra text field with 400 for an allowed role, calling nothing and saving nothing", async () => {
    newModel();
    const app = buildApp(true);
    const { authorization } = await signIn(app, "MANAGER");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf")
      .field("note", "please approve");

    expect(response.status).toBe(400);
    expect(response.type).toBe("application/problem+json");
    expect(response.body).toMatchObject({
      detail: "Send exactly one PDF file in the field file.",
    });
    expect(model.createMessage).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
  });

  it.each(["ADMIN", "FINANCE"] as const)(
    "answers 403 for the role %s before looking at an extra text field",
    async (role) => {
      newModel();
      const app = buildApp(true);
      const { authorization } = await signIn(app, role);
      const before = await snapshot();

      const response = await request(app)
        .post("/api/v1/triage")
        .set("Authorization", authorization)
        .attach("file", validPdf, "order.pdf")
        .field("note", "please approve");

      expect(response.status).toBe(403);
      expect(model.createMessage).not.toHaveBeenCalled();
      expect(await snapshot()).toEqual(before);
    },
  );

  it("refuses a file that is not a PDF and records it with the requesting user", async () => {
    newModel();
    const app = buildApp(true);
    const { user, authorization } = await signIn(app, "MANAGER");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), {
        filename: "order.pdf",
        contentType: "image/png",
      });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      detail: "The file could not be read.",
    });
    expect(model.createMessage).not.toHaveBeenCalled();
    const rows = await testDatabase.database.unreadDocument.findMany({
      where: { requestedById: user.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: "not_a_pdf",
      mimeType: "image/png",
      sizeBytes: 6,
    });
    expect(await snapshot()).toEqual({ ...before, unread: before.unread + 1 });
  });

  it("answers 413 over 10 MiB and records nothing", async () => {
    newModel();
    const app = buildApp(true);
    const { authorization } = await signIn(app, "MANAGER");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", Buffer.alloc(10 * MIB + 1, "x"), "huge.pdf");

    expect(response.status).toBe(413);
    expect(await snapshot()).toEqual(before);
  });

  it("answers 503 for a readable PDF when no model is configured, and records nothing", async () => {
    newModel();
    const app = buildApp(false);
    const { authorization } = await signIn(app, "MANAGER");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      detail: "Triage is not available in this environment.",
    });
    expect(await snapshot()).toEqual(before);
  });

  it("refuses an unreadable file with 422 even when no model is configured", async () => {
    newModel();
    const app = buildApp(false);
    const { user, authorization } = await signIn(app, "MANAGER");

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", Buffer.from("plain text"), "note.txt");

    expect(response.status).toBe(422);
    expect(
      await testDatabase.database.unreadDocument.count({
        where: { requestedById: user.id },
      }),
    ).toBe(1);
  });

  it("confirms the customer from the database and changes no data", async () => {
    newModel();
    const app = buildApp(true);
    const { authorization } = await signIn(app, "MANAGER");
    const customer = await testDatabase.database.customer.create({
      data: customerData({ cnpj: CUSTOMER_CNPJ, name: "Mercado Alfa" }),
    });
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      classification: "order",
      customer: {
        outcome: "confirmed",
        match: {
          id: customer.id,
          erpId: customer.erpId,
          name: "Mercado Alfa",
          cnpj: CUSTOMER_CNPJ,
        },
        options: [],
      },
    });
    expect((response.body as { orderProposal: unknown }).orderProposal).toEqual(
      {
        lines: [],
        items: [],
        proposedTotalCents: 0,
        customerChecks: [
          {
            customerId: customer.id,
            status: "ACTIVE",
            availableCreditCents: 5_000_000,
            overdueCount: 0,
            overdueTotalCents: 0,
          },
        ],
        alerts: [],
      },
    );
    expect(await snapshot()).toEqual(before);
  });

  it("answers 502 with the safe detail when the simulated model client fails with a message that holds the key, and neither the body nor the headers show it", async () => {
    newModel(() =>
      Promise.reject(new Error(`401 invalid key ${KEY_SENTINEL}`)),
    );
    const app = buildApp(true);
    const { authorization } = await signIn(app, "MANAGER");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(502);
    expect(response.body).toMatchObject({
      detail: "The triage could not be completed. Try again.",
    });
    expect(response.text).not.toContain(KEY_SENTINEL);
    expect(JSON.stringify(response.headers)).not.toContain(KEY_SENTINEL);
    expect(await snapshot()).toEqual(before);
  });

  it("never carries the key in the body or headers of a success, a refusal, or a bad request", async () => {
    newModel();
    const app = buildApp(true);
    const { authorization } = await signIn(app, "MANAGER");
    const post = () =>
      request(app).post("/api/v1/triage").set("Authorization", authorization);

    const responses = [
      await post().attach("file", validPdf, "order.pdf"),
      await post().attach("file", Buffer.from("plain text"), "note.txt"),
      await post().send({ file: "text" }),
    ];

    expect(responses.map((response) => response.status)).toEqual([
      200, 422, 400,
    ]);
    for (const response of responses) {
      expect(response.text).not.toContain(KEY_SENTINEL);
      expect(JSON.stringify(response.headers)).not.toContain(KEY_SENTINEL);
    }
  });

  it("serves the contract in the published OpenAPI document", async () => {
    newModel();
    const app = buildApp(true);

    const response = await request(app).get("/openapi.json");

    expect(response.status).toBe(200);
    const body = response.body as { paths: Record<string, unknown> };
    expect(body.paths["/api/v1/triage"]).toBeDefined();
  });
});

// ---- seller portfolio (RN-08) ----

// An invented CNPJ with valid check digits, different for each number.
function validCnpj(seed: number): string {
  const digit = (digits: string) => {
    let weight = digits.length - 7;
    let sum = 0;
    for (const value of digits) {
      sum += Number(value) * weight;
      weight = weight === 2 ? 9 : weight - 1;
    }
    return String(sum % 11 < 2 ? 0 : 11 - (sum % 11));
  };
  const base = `${String(seed).padStart(8, "0")}0001`;
  const first = digit(base);
  return `${base}${first}${digit(base + first)}`;
}

let cnpjSeed = 40_000_000;
const newCnpj = () => validCnpj((cnpjSeed += 1));
let amountSeed = 700_000_000;

async function newSeller() {
  return testDatabase.database.user.create({
    data: userData({ role: "SELLER" }),
  });
}

// A customer with one receivable and one contract, all recognizable.
async function newCustomer(
  sellerId: string | null,
  overrides: { name?: string; cnpj?: string } = {},
) {
  const { database } = testDatabase;
  const customer = await database.customer.create({
    data: customerData({
      erpId: `ERP-${randomUUID()}`,
      name: `Loja ${randomUUID()}`,
      cnpj: newCnpj(),
      sellerId,
      ...overrides,
    }),
  });
  const receivable = await database.receivable.create({
    data: receivableData({
      customerId: customer.id,
      amountCents: (amountSeed += 1),
    }),
  });
  const contract = await database.contract.create({
    data: contractData({
      customerId: customer.id,
      number: `CT-${randomUUID()}`,
    }),
  });
  // Everything stored about the customer that must not leak.
  const secrets = [
    customer.id,
    customer.erpId,
    customer.name,
    customer.cnpj,
    receivable.id,
    String(receivable.amountCents),
    contract.id,
    contract.number,
  ];
  return { ...customer, receivable, contract, secrets };
}

type SeededCustomer = Awaited<ReturnType<typeof newCustomer>>;

// A model that asks the tools about one customer, even by its internal id, as a
// manipulated model could, and then reports what the document says.
function modelAsking(
  customer: SeededCustomer,
  cnpjs: string[] = [customer.cnpj],
) {
  const calls: [string, object][] = [
    ["find_customer", { cnpj: customer.cnpj }],
    ["find_customer", { name: customer.name }],
    ["list_receivables", { customerId: customer.id }],
    ["list_contracts", { customerId: customer.id }],
  ];
  let turn = 0;
  return newModel(() => {
    turn += 1;
    return Promise.resolve(
      turn === 1
        ? {
            content: calls.map(([name, input], index) => ({
              type: "tool_use" as const,
              id: `call-${String(index)}`,
              name,
              input,
            })),
          }
        : answer(cnpjs),
    );
  });
}

// What the tools handed to the model, one entry per call.
function toolResults(): { content: string; isError: boolean }[] {
  const [first] = model.createMessage.mock.calls[0] as [ModelRequest];
  return first.messages
    .flatMap((message) => message.content)
    .flatMap((block) => (block.type === "tool_result" ? [block] : []))
    .map(({ content, isError }) => ({ content, isError }));
}

function option(customer: SeededCustomer) {
  const { id, erpId, name, cnpj } = customer;
  return { id, erpId, name, cnpj };
}

async function triageAs(app: Express, authorization: string) {
  return request(app)
    .post("/api/v1/triage")
    .set("Authorization", authorization)
    .attach("file", validPdf, "order.pdf");
}

function expectToolsToShow(customer: SeededCustomer) {
  const [byCnpj, byName, receivables, contracts] = toolResults();
  expect(byCnpj?.content).toContain(customer.id);
  expect(byName?.content).toContain(customer.id);
  expect(receivables?.content).toContain(customer.receivable.id);
  expect(contracts?.content).toContain(customer.contract.id);
}

describe("a seller's triage sees only the seller's own customers", () => {
  it("confirms the seller's own customer and shows the agent its records", async () => {
    newModel();
    const signInApp = buildApp(true);
    const { user, authorization } = await signIn(signInApp, "SELLER");
    const own = await newCustomer(user.id);
    modelAsking(own);
    const app = buildApp(true);

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      customer: { outcome: "confirmed", match: option(own), options: [] },
    });
    expectToolsToShow(own);
  });

  it.each([
    ["another seller's customer", async () => (await newSeller()).id],
    ["a customer without a seller", () => Promise.resolve(null)],
  ])(
    "does not find %s, and no data of it reaches the model or the response",
    async (_label, ownerId) => {
      newModel();
      const signInApp = buildApp(true);
      const { authorization } = await signIn(signInApp, "SELLER");
      const hidden = await newCustomer(await ownerId());
      modelAsking(hidden);
      const app = buildApp(true);

      const response = await triageAs(app, authorization);

      expect(response.status).toBe(200);
      expect((response.body as { customer: unknown }).customer).toEqual({
        outcome: "not_found",
        match: null,
        options: [],
      });
      const results = toolResults();
      expect(results).toEqual(
        Array.from({ length: 4 }, () => ({ content: "[]", isError: false })),
      );
      for (const secret of hidden.secrets) {
        expect(response.text).not.toContain(secret);
        expect(JSON.stringify(results)).not.toContain(secret);
      }
    },
  );

  it.each(["name", "two CNPJs"] as const)(
    "offers only the seller's own customers when a person must choose by %s",
    async (by) => {
      newModel();
      const signInApp = buildApp(true);
      const { user, authorization } = await signIn(signInApp, "SELLER");
      const word = randomUUID();
      const own = await newCustomer(user.id, { name: `${word} A own` });
      const foreign = await newCustomer((await newSeller()).id, {
        name: `${word} B foreign`,
      });
      const orphan = await newCustomer(null, { name: `${word} C orphan` });
      newModel(() =>
        Promise.resolve(
          by === "name"
            ? answer([], word)
            : answer([own.cnpj, foreign.cnpj, orphan.cnpj]),
        ),
      );
      const app = buildApp(true);

      const response = await triageAs(app, authorization);

      expect(response.status).toBe(200);
      expect((response.body as { customer: unknown }).customer).toEqual({
        outcome: "needs_choice",
        match: null,
        options: [option(own)],
      });
      for (const secret of [...foreign.secrets, ...orphan.secrets]) {
        // The shared word is part of the names, not a name by itself.
        expect(response.text).not.toContain(secret);
      }
    },
  );

  it("decides a CNPJ shared with another seller's customer among the seller's own", async () => {
    newModel();
    const signInApp = buildApp(true);
    const { user, authorization } = await signIn(signInApp, "SELLER");
    const cnpj = newCnpj();
    const own = await newCustomer(user.id, { cnpj });
    const foreign = await newCustomer((await newSeller()).id, { cnpj });
    newModel(() => Promise.resolve(answer([cnpj])));
    const app = buildApp(true);

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      customer: { outcome: "confirmed", match: option(own), options: [] },
    });
    expect(response.text).not.toContain(foreign.id);
  });

  it.each([
    ["another seller's customer", async () => (await newSeller()).id],
    ["a customer without a seller", () => Promise.resolve(null)],
  ])("lets a sales manager see %s", async (_label, ownerId) => {
    newModel();
    const signInApp = buildApp(true);
    const { authorization } = await signIn(signInApp, "MANAGER");
    const customer = await newCustomer(await ownerId());
    modelAsking(customer);
    const app = buildApp(true);

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      customer: { outcome: "confirmed", match: option(customer), options: [] },
    });
    expectToolsToShow(customer);
  });
});

// The provider client is built from the environment variables themselves, as
// the server does at startup: here they are parsed, not hand-made.
function buildAppFromVariables(variables: Record<string, string>) {
  return createApp({
    database: testDatabase.database,
    environment: parseEnvironment({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: testDatabase.databaseUrl,
      ERP_API_URL: "https://erp.example.invalid",
      ERP_API_KEY: "fake-erp-key-for-tests",
      ERP_SYNC_ENABLED: "false",
      ...variables,
    }),
    erpSyncService: erpDouble(),
  });
}

describe("POST /api/v1/triage with the model configured by environment variables", () => {
  it.each([
    ["a model name but no key", { ANTHROPIC_MODEL: "test-model" }],
    [
      "a model name and a blank key",
      { ANTHROPIC_MODEL: "test-model", ANTHROPIC_API_KEY: "  " },
    ],
    ["a key but no model name", { ANTHROPIC_API_KEY: KEY_SENTINEL }],
  ])("answers 503 with %s", async (_label, variables) => {
    const app = buildAppFromVariables(variables);
    const { authorization } = await signIn(app, "MANAGER");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      detail: "Triage is not available in this environment.",
    });
    expect(response.text).not.toContain(KEY_SENTINEL);
    expect(await snapshot()).toEqual(before);
  });
});

describe("each triage through the app stores one agent run", () => {
  interface RunRow {
    document_type: string | null;
    result: string;
    tools_called: string[];
    tools_refused: string[];
    input_tokens: number;
    output_tokens: number;
    estimated_cost_microcents: bigint | null;
  }

  const PRICES = {
    ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS: 300,
    ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS: 1_500,
  };

  beforeEach(async () => {
    // Guarded, so a missing table fails the test that needs it and not here.
    await testDatabase.database.$executeRawUnsafe(
      "DO $$ BEGIN IF to_regclass('agent_runs') IS NOT NULL THEN TRUNCATE agent_runs; END IF; END $$",
    );
  });

  function buildRecordingApp(
    options: { prices?: typeof PRICES; withModel?: boolean } = {},
  ) {
    const withModel = options.withModel ?? true;
    return createApp({
      database: testDatabase.database,
      environment: createTestEnvironment({
        DATABASE_URL: testDatabase.databaseUrl,
        ...(withModel
          ? { ANTHROPIC_API_KEY: KEY_SENTINEL, ANTHROPIC_MODEL: "test-model" }
          : {}),
        ...options.prices,
      }),
      erpSyncService: erpDouble(),
      ...(withModel ? { triageModel: model } : {}),
    });
  }

  function answeringWithUsage() {
    return newModel(() =>
      Promise.resolve({
        ...answer(),
        usage: { inputTokens: 3_700, outputTokens: 450 },
      }),
    );
  }

  function send(
    app: Express,
    authorization: string,
    content: Buffer = validPdf,
  ) {
    return request(app)
      .post("/api/v1/triage")
      .set("authorization", authorization)
      .attach("file", content, {
        filename: "order.pdf",
        contentType: "application/pdf",
      });
  }

  function runRows() {
    return testDatabase.database.$queryRaw<RunRow[]>`
      SELECT document_type::text, result::text, tools_called, tools_refused,
             input_tokens, output_tokens, estimated_cost_microcents
      FROM agent_runs ORDER BY started_at`;
  }

  // Every table of the schema, so a write anywhere is seen.
  async function rowCounts() {
    const { database } = testDatabase;
    const tables = await database.$queryRaw<{ name: string }[]>`
      SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public'`;
    const counts: Record<string, number> = {};
    for (const { name } of tables) {
      const [row] = await database.$queryRawUnsafe<{ total: number }[]>(
        `SELECT count(*)::int AS total FROM "${name}"`,
      );
      counts[name] = row?.total ?? 0;
    }
    return counts;
  }

  function newRows(
    before: Record<string, number>,
    after: Record<string, number>,
  ) {
    return Object.fromEntries(
      Object.entries(after)
        .map(([name, total]) => [name, total - (before[name] ?? 0)] as const)
        .filter(([, added]) => added !== 0),
    );
  }

  it("Successful triage stores nothing: exactly one run and no other new record, with its cost from the environment prices", async () => {
    answeringWithUsage();
    const app = buildRecordingApp({ prices: PRICES });
    const { authorization } = await signIn(app, "MANAGER");
    const before = await rowCounts();

    const response = await send(app, authorization);

    expect(response.status).toBe(200);
    expect(newRows(before, await rowCounts())).toEqual({ agent_runs: 1 });
    expect(await runRows()).toEqual([
      {
        document_type: "order",
        result: "success",
        tools_called: [],
        tools_refused: [],
        input_tokens: 3_700,
        output_tokens: 450,
        estimated_cost_microcents: 1_785_000n,
      },
    ]);
  });

  it("Prices not configured: the run is still saved, with no cost", async () => {
    answeringWithUsage();
    const app = buildRecordingApp();
    const { authorization } = await signIn(app, "MANAGER");

    const response = await send(app, authorization);

    expect(response.status).toBe(200);
    expect(await runRows()).toMatchObject([
      {
        result: "success",
        input_tokens: 3_700,
        output_tokens: 450,
        estimated_cost_microcents: null,
      },
    ]);
  });

  it("Successful triage while the record cannot be saved: the same answer leaves, after the save was attempted", async () => {
    const { database } = testDatabase;
    answeringWithUsage();
    const app = buildRecordingApp();
    const { authorization } = await signIn(app, "MANAGER");
    const expected = await send(app, authorization);
    // A sequence keeps its value when the insert is rolled back, so it proves
    // that the save was tried.
    await database.$executeRawUnsafe("CREATE SEQUENCE agent_run_attempts");
    await database.$executeRawUnsafe(
      "CREATE FUNCTION fail_agent_run() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('agent_run_attempts'); RAISE EXCEPTION 'refused by the test'; END $$",
    );
    try {
      await database.$executeRawUnsafe(
        "CREATE TRIGGER fail_agent_run BEFORE INSERT ON agent_runs FOR EACH ROW EXECUTE FUNCTION fail_agent_run()",
      );

      const response = await send(app, authorization);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(expected.body);
      expect(
        await database.$queryRaw`SELECT is_called, last_value FROM agent_run_attempts`,
      ).toEqual([{ is_called: true, last_value: 1n }]);
      expect(await runRows()).toHaveLength(1);
    } finally {
      await database.$executeRawUnsafe(
        "DROP FUNCTION IF EXISTS fail_agent_run() CASCADE",
      );
      await database.$executeRawUnsafe("DROP SEQUENCE agent_run_attempts");
    }
  });

  it("A run entry holds no document content: no stored field carries the file, its text, tool arguments, or the customer", async () => {
    const text = "SENTINEL-DOCUMENT-TEXT";
    const customer = await testDatabase.database.customer.create({
      data: customerData({
        name: "SENTINEL CUSTOMER LTDA",
        cnpj: "61636375000137",
      }),
    });
    const pdf = Buffer.from(`%PDF-1.4 ${text}`);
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
            name: "export\u0000_document",
            input: { content: text },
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
            }),
          },
        ],
      },
    ];
    newModel(() => Promise.resolve(replies.shift() ?? answer()));
    const app = buildRecordingApp();
    const { user, authorization } = await signIn(app, "MANAGER");

    const response = await send(app, authorization, pdf);

    expect(response.status).toBe(200);
    const rows = await testDatabase.database.$queryRaw<
      { stored: string }[]
    >`SELECT row_to_json(agent_runs)::text AS stored FROM agent_runs`;
    expect(rows).toHaveLength(1);
    const stored = rows[0]?.stored ?? "";
    expect(stored).toContain("export_document");
    for (const secret of [
      text,
      pdf.toString("base64"),
      customer.name,
      customer.cnpj,
      customer.id,
      user.id,
      user.email,
      "order.pdf",
    ]) {
      expect(stored).not.toContain(secret);
    }
  });

  it.each([
    [
      "Two invalid answers in a row",
      502,
      "invalid_answer",
      () =>
        Promise.resolve<ModelResponse>({
          content: [{ type: "text", text: "not json" }],
        }),
    ],
    [
      "Provider unavailable",
      502,
      "provider_error",
      () => Promise.reject(new ProviderFailedError()),
    ],
  ])(
    "%s: the only new record is one run",
    async (_scenario, status, result, behaviour) => {
      newModel(behaviour);
      const app = buildRecordingApp();
      const { authorization } = await signIn(app, "MANAGER");
      const before = await rowCounts();

      const response = await send(app, authorization);

      expect(response.status).toBe(status);
      expect(newRows(before, await rowCounts())).toEqual({ agent_runs: 1 });
      expect(await runRows()).toMatchObject([{ result, document_type: null }]);
    },
  );

  it("Model too slow: the 504 leaves one run and no other new record", async () => {
    let signal: AbortSignal | undefined;
    model = {
      createMessage: vi.fn((asked: ModelRequest) => {
        signal = asked.signal;
        return new Promise<ModelResponse>((_resolve, reject) => {
          asked.signal.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        });
      }),
    };
    const app = buildRecordingApp();
    const { authorization } = await signIn(app, "MANAGER");
    const before = await rowCounts();
    // Only the timers are faked, and they still follow real time, so the
    // database keeps working while the 60 seconds are skipped.
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout"],
      shouldAdvanceTime: true,
    });
    let response: request.Response;
    try {
      const pending = send(app, authorization).then((sent) => sent);
      await vi.waitFor(() => {
        expect(signal).toBeDefined();
      });
      await vi.advanceTimersByTimeAsync(60_000);
      response = await pending;
    } finally {
      vi.useRealTimers();
    }

    expect(response.status).toBe(504);
    // The run of a triage that ends at the limit may be written just after.
    await vi.waitFor(async () => {
      expect(newRows(before, await rowCounts())).toEqual({ agent_runs: 1 });
    });
    expect(await runRows()).toMatchObject([{ result: "timeout" }]);
  });

  it.each([
    [413, true, Buffer.concat([validPdf, Buffer.alloc(10 * MIB)])],
    [503, false, validPdf],
  ])(
    "Failed triage stores no result: a %i leaves no new record",
    async (status, withModel, content) => {
      newModel();
      const app = buildRecordingApp({ withModel });
      const { authorization } = await signIn(app, "MANAGER");
      const before = await rowCounts();

      const response = await send(app, authorization, content);

      expect(response.status).toBe(status);
      expect(newRows(before, await rowCounts())).toEqual({});
    },
  );
});

// ---- contract proposal (US-020, RN-10) ----

function contractAnswer(cnpj: string): ModelResponse {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          classification: "contract",
          reason: "Supply contract.",
          cnpjs: [cnpj],
          customerName: null,
          notes: [],
          contract: {
            number: `CF-${randomUUID()}`,
            customerName: null,
            customerCnpj: cnpj,
            signingDate: "Recife, 10 de dezembro de 2025.",
            start: null,
            end: null,
            term: "12 (doze) meses, contados da data de sua assinatura",
            noticePeriod: "15 (quinze) dias",
            paymentTerms: "boleto bancário em 28 dias",
            minMonthlyVolume: "R$ 35.000,00",
            renewal: null,
            statesAutomaticRenewal: false,
            amendments: [],
          },
        }),
      },
    ],
  };
}

describe("a contract triage proposes the registration and stores nothing", () => {
  it("answers a manager with the proposal, confirmed customer, and computed dates", async () => {
    newModel();
    const signInApp = buildApp(true);
    const { authorization } = await signIn(signInApp, "MANAGER");
    const customer = await newCustomer(null);
    newModel(() => Promise.resolve(contractAnswer(customer.cnpj)));
    const contractsBefore = await testDatabase.database.contract.count();
    const app = buildApp(true);

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      classification: "contract",
      contractProposal: {
        proposed: {
          customer: {
            outcome: "confirmed",
            match: option(customer),
            options: [],
          },
          startDate: "2025-12-10",
          endDate: "2026-12-09",
          noticeDays: 15,
          noticeDeadline: "2026-11-24",
          minVolumeCents: 3_500_000,
        },
      },
    });
    expect(await testDatabase.database.contract.count()).toBe(contractsBefore);
  });

  it("does not find another seller's customer as the contracting party", async () => {
    newModel();
    const signInApp = buildApp(true);
    const { authorization } = await signIn(signInApp, "SELLER");
    const hidden = await newCustomer((await newSeller()).id);
    newModel(() => Promise.resolve(contractAnswer(hidden.cnpj)));
    const app = buildApp(true);

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      contractProposal: {
        proposed: {
          customer: { outcome: "not_found", match: null, options: [] },
        },
      },
    });
    expect(response.text).not.toContain(hidden.id);
    expect(response.text).not.toContain(hidden.name);
  });
});

// ---- the order proposal (S3-02) ----

function writtenLine(code: string | null, overrides: object = {}) {
  return {
    code,
    description: "Item as written in the document",
    quantity: "50",
    unit: "UN",
    unitPrice: "R$ 18,90",
    excerpt: "Item as written in the document 50 UN R$ 18,90",
    ...overrides,
  };
}

async function newProduct(active: boolean, listPriceCents = 1890) {
  return testDatabase.database.product.create({
    data: productData({
      erpId: `ORD-${randomUUID().slice(0, 8)}`,
      // Agrees with the written "Item as written in the document" (review F-03).
      description: `Item ${randomUUID()}`,
      active,
      listPriceCents,
    }),
  });
}

describe("the order proposal of a triage, from the real catalog and customers", () => {
  it("links the written codes to the stored catalog, checks the customer, saves nothing, and keeps both out of the model", async () => {
    const { database } = testDatabase;
    const seedApp = buildApp(true);
    const { authorization } = await signIn(seedApp, "MANAGER");
    const customer = await newCustomer(null);
    const active = await newProduct(true);
    const inactive = await newProduct(false);
    newModel(() =>
      Promise.resolve(
        answer([customer.cnpj], null, [
          writtenLine(active.erpId),
          writtenLine(inactive.erpId),
        ]),
      ),
    );
    const app = buildApp(true);
    const before = await snapshot();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    const proposal = (response.body as { orderProposal: unknown })
      .orderProposal;
    expect(proposal).toMatchObject({
      lines: [
        { status: "linked", quantity: 50, priceDiffers: false },
        { status: "inactive_product", quantity: null },
      ],
      items: [{ productId: active.id, quantity: 50, subtotalCents: 94500 }],
      proposedTotalCents: 94500,
      customerChecks: [
        {
          customerId: customer.id,
          status: "ACTIVE",
          availableCreditCents: 5_000_000 - customer.receivable.amountCents,
          overdueCount: 1,
          overdueTotalCents: customer.receivable.amountCents,
        },
      ],
      alerts: [
        {
          code: "over_credit_limit",
          customerId: customer.id,
          lineIndex: null,
        },
        {
          code: "overdue_receivables",
          customerId: customer.id,
          lineIndex: null,
        },
        { code: "inactive_product", customerId: null, lineIndex: 1 },
      ],
    });
    expect(await snapshot()).toEqual(before);
    expect(await database.order.count()).toBe(before.orders);
    const sent = JSON.stringify(model.createMessage.mock.calls);
    expect(sent).not.toContain(active.description);
    expect(sent).not.toContain(active.id);
    expect(sent).not.toContain(String(customer.receivable.amountCents));
    // The proposal never reaches the ERP.
    const erpUrl = createTestEnvironment().ERP_API_URL;
    const urls = fetchSpy.mock.calls.map(([input]) =>
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    expect(urls.filter((url) => url.startsWith(erpUrl))).toEqual([]);
  });

  it("answers null for a contract that carries order lines", async () => {
    const seedApp = buildApp(true);
    const { authorization } = await signIn(seedApp, "MANAGER");
    const customer = await newCustomer(null);
    newModel(() =>
      Promise.resolve(
        answer([customer.cnpj], null, [writtenLine("X-1")], "contract"),
      ),
    );
    const app = buildApp(true);

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      classification: "contract",
      orderProposal: null,
    });
  });

  it("checks only the seller's own customers when a person must choose", async () => {
    const seedApp = buildApp(true);
    const { user, authorization } = await signIn(seedApp, "SELLER");
    const word = randomUUID();
    const own = await newCustomer(user.id, { name: `${word} A own` });
    const foreign = await newCustomer((await newSeller()).id, {
      name: `${word} B foreign`,
    });
    newModel(() => Promise.resolve(answer([], word, [writtenLine("X-1")])));
    const app = buildApp(true);

    const response = await triageAs(app, authorization);

    expect(response.status).toBe(200);
    const proposal = (
      response.body as {
        orderProposal: { customerChecks: { customerId: string }[] };
      }
    ).orderProposal;
    expect(proposal.customerChecks.map((check) => check.customerId)).toEqual([
      own.id,
    ]);
    for (const secret of [
      foreign.id,
      foreign.name,
      String(foreign.receivable.amountCents),
    ]) {
      expect(response.text).not.toContain(secret);
    }
  });
});
