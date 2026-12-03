import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";

import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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

function answer(): ModelResponse {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          classification: "order",
          reason: "Purchase order.",
          cnpjs: ["12.345.678/0001-95"],
          customerName: null,
          notes: [],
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
  role: "ADMIN" | "SELLER",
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

// Sends a large multipart upload without credentials. The server answers 401
// before reading the body and may close the connection while the client is
// still writing, so a write error after the answer arrived is expected and
// ignored. Only a failure before any answer is reported.
async function postLargeUploadWithoutCredentials(
  app: Express,
  bytes: number,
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

    const response = await postLargeUploadWithoutCredentials(app, 11 * MIB);

    expect(response.status).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(model.createMessage).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
  });

  it("answers 403 for a seller and does nothing", async () => {
    newModel();
    const app = buildApp(true);
    const { authorization } = await signIn(app, "SELLER");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", Buffer.from("plain text"), "note.txt");

    expect(response.status).toBe(403);
    expect(model.createMessage).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
  });

  it("answers 401 to the static administrator token", async () => {
    newModel();
    const app = buildApp(true);

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", `Bearer ${STATIC_TOKEN}`)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(401);
    expect(model.createMessage).not.toHaveBeenCalled();
  });

  it("refuses a file that is not a PDF and records it with the requesting administrator", async () => {
    newModel();
    const app = buildApp(true);
    const { user, authorization } = await signIn(app, "ADMIN");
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
      detail: "Não foi possível ler este arquivo",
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
    const { authorization } = await signIn(app, "ADMIN");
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
    const { authorization } = await signIn(app, "ADMIN");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      detail: "A triagem não está disponível neste ambiente.",
    });
    expect(await snapshot()).toEqual(before);
  });

  it("refuses an unreadable file with 422 even when no model is configured", async () => {
    newModel();
    const app = buildApp(false);
    const { user, authorization } = await signIn(app, "ADMIN");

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
    const { authorization } = await signIn(app, "ADMIN");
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
    expect(await snapshot()).toEqual(before);
  });

  it("answers 502 on a provider failure and never shows the key in the body or headers", async () => {
    newModel(() =>
      Promise.reject(new Error(`401 invalid key ${KEY_SENTINEL}`)),
    );
    const app = buildApp(true);
    const { authorization } = await signIn(app, "ADMIN");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(502);
    expect(response.body).toMatchObject({
      detail: "Não foi possível concluir a triagem. Tente novamente.",
    });
    expect(response.text).not.toContain(KEY_SENTINEL);
    expect(JSON.stringify(response.headers)).not.toContain(KEY_SENTINEL);
    expect(await snapshot()).toEqual(before);
  });

  it("never carries the key in the body or headers of a success, a refusal, or a bad request", async () => {
    newModel();
    const app = buildApp(true);
    const { authorization } = await signIn(app, "ADMIN");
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
    const { authorization } = await signIn(app, "ADMIN");
    const before = await snapshot();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("Authorization", authorization)
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      detail: "A triagem não está disponível neste ambiente.",
    });
    expect(response.text).not.toContain(KEY_SENTINEL);
    expect(await snapshot()).toEqual(before);
  });
});
