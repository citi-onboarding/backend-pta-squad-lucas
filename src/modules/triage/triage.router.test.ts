import type { AddressInfo } from "node:net";

import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  HttpProblem,
  notFoundHandler,
  problemHandler,
} from "../../shared/http/problem.js";
import { setRequestIdentity } from "../../shared/http/request-identity.js";
import { createLogger } from "../../shared/logging/logger.js";
import type {
  AgentRunEntry,
  StoredAgentRun,
} from "./triage.agent-runs.repository.js";
import type { AgentRunHistory } from "./triage.agent-runs.service.js";
import {
  DocumentRejectedError,
  type AgentModelClient,
  type ModelRequest,
  type ModelResponse,
} from "./triage.agent.js";
import { createTriageRouter } from "./triage.router.js";
import {
  createTriageService,
  type UnreadDocumentEntry,
} from "./triage.service.js";
import { createTriageTools } from "./triage.tools.js";
import type {
  CatalogProduct,
  CustomerForProposal,
} from "./triage-order-draft.js";
import type {
  CustomerLookup,
  CustomerRecord,
} from "./triage-customer-decision.js";

const MIB = 1024 * 1024;
const REQUESTING_USER = "user-1";
const alfa: CustomerRecord = {
  id: "cus-1",
  erpId: "C0001",
  name: "Mercado Alfa",
  cnpj: "12345678000195",
};

// ---- the HTTP edge: a guard that stands in for the session check ----

const accessGuard: RequestHandler = (incoming, response, next) => {
  const role = incoming.get("x-test-role");
  if (role === undefined) {
    next(new HttpProblem(401, "Unauthorized", "Credentials are required."));
    return;
  }
  if (role !== "SELLER" && role !== "MANAGER") {
    next(
      new HttpProblem(403, "Forbidden", "Seller or manager role is required."),
    );
    return;
  }
  setRequestIdentity(response, {
    id: REQUESTING_USER,
    role,
    erpSellerName: null,
  });
  next();
};

// ---- the simulated model ----

const emptyContract = {
  number: null,
  customerName: null,
  customerCnpj: null,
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

function answerWith(overrides: Record<string, unknown> = {}): ModelResponse {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          classification: "order",
          reason: "The document is a purchase order.",
          cnpjs: ["12.345.678/0001-95"],
          customerName: null,
          notes: [],
          order: { lines: [] },
          ...overrides,
        }),
      },
    ],
  };
}

function modelReturning(
  ...responses: (ModelResponse | Error)[]
): AgentModelClient & { createMessage: ReturnType<typeof vi.fn> } {
  let next = 0;
  return {
    createMessage: vi.fn(() => {
      const response = responses[Math.min(next, responses.length - 1)];
      next += 1;
      if (response === undefined) {
        return Promise.reject(new Error("The script is empty."));
      }
      return response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response);
    }),
  };
}

function modelThatNeverAnswers(): AgentModelClient {
  return {
    createMessage: (request: ModelRequest) =>
      new Promise((_resolve, reject) => {
        request.signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      }),
  };
}

// ---- the other ports ----

function fakeRepository() {
  return {
    findCustomers: vi.fn(() => Promise.resolve([])),
    listReceivables: vi.fn(() => Promise.resolve([])),
    listProducts: vi.fn(() => Promise.resolve([])),
    listContracts: vi.fn(() => Promise.resolve([])),
    listCatalog: vi.fn((): Promise<CatalogProduct[]> => Promise.resolve([])),
    readCustomerChecks: vi.fn((): Promise<CustomerForProposal[]> =>
      Promise.resolve([]),
    ),
  };
}

function directory(customers: CustomerRecord[]): CustomerLookup {
  return {
    findByCnpjs: (cnpjs) =>
      Promise.resolve(customers.filter((item) => cnpjs.includes(item.cnpj))),
    findNameCandidates: () => Promise.resolve(customers),
  };
}

function createTestApp(
  options: {
    model?: AgentModelClient | null;
    customers?: CustomerLookup;
    repository?: ReturnType<typeof fakeRepository>;
    saveFails?: boolean;
    timeoutMs?: number;
    now?: Date;
  } = {},
) {
  const entries: UnreadDocumentEntry[] = [];
  const logLines: string[] = [];
  const model =
    options.model === undefined ? modelReturning(answerWith()) : options.model;
  const repository = options.repository ?? fakeRepository();
  const service = createTriageService({
    model,
    tools: createTriageTools(repository),
    orderReads: {
      listCatalog: repository.listCatalog,
      readCustomerChecks: repository.readCustomerChecks,
    },
    now: () => options.now ?? new Date("2026-12-07T15:00:00Z"),
    customers: options.customers ?? directory([alfa]),
    unreadDocuments: {
      record: vi.fn((entry: UnreadDocumentEntry) => {
        if (options.saveFails === true) {
          return Promise.reject(new Error("could not save"));
        }
        entries.push(entry);
        return Promise.resolve();
      }),
    },
    logger: createLogger(
      { LOG_LEVEL: "debug" },
      {
        write(line: string) {
          logLines.push(line);
        },
      },
    ),
    ...(options.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.timeoutMs }),
  });

  const app = express();
  app.use("/api/v1/triage", createTriageRouter({ service, accessGuard }));
  app.use(notFoundHandler);
  app.use(problemHandler);

  return { app, model, entries, logLines };
}

// ---- request helpers ----

const validPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");

interface Upload {
  content: Buffer;
  filename?: string;
  contentType?: string;
}

function upload(app: express.Express, file?: Upload, role = "MANAGER") {
  const pending = request(app).post("/api/v1/triage").set("x-test-role", role);
  if (file === undefined) {
    return pending;
  }
  return pending.attach("file", file.content, {
    filename: file.filename ?? "order.pdf",
    contentType: file.contentType ?? "application/pdf",
  });
}

function pdfOfSize(bytes: number): Buffer {
  const header = Buffer.from("%PDF-1.4\n");
  return Buffer.concat([header, Buffer.alloc(bytes - header.length)]);
}

function expectProblem(
  response: request.Response,
  status: number,
  detail: string,
) {
  expect(response.status).toBe(status);
  expect(response.type).toBe("application/problem+json");
  expect(response.body).toMatchObject({
    type: expect.any(String) as unknown,
    title: expect.any(String) as unknown,
    status,
    detail,
  });
}

const EXACTLY_ONE_FILE = "Send exactly one PDF file in the field file.";
const UNREADABLE = "The file could not be read.";
const NOT_COMPLETED = "The triage could not be completed. Try again.";

// ---- tests ----

describe("a readable PDF is triaged", () => {
  it("answers 200 with the six documented fields, the confirmed customer, no contract proposal, and an empty order proposal", async () => {
    const { app, entries } = createTestApp();

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    expect(response.type).toBe("application/json");
    expect(response.body).toEqual({
      classification: "order",
      reason: "The document is a purchase order.",
      customer: { outcome: "confirmed", match: alfa, options: [] },
      notes: [],
      steps: expect.any(Array) as unknown,
      contractProposal: null,
      orderProposal: {
        lines: [],
        items: [],
        proposedTotalCents: 0,
        customerChecks: [],
        alerts: [],
      },
    });
    expect(entries).toHaveLength(0);
  });

  it("accepts a PDF by its content whatever the declared type or name", async () => {
    const { app } = createTestApp();

    const response = await upload(app, {
      content: validPdf,
      filename: "scan.bin",
      contentType: "application/octet-stream",
    });

    expect(response.status).toBe(200);
  });

  it("has no page-count rule of its own: a buffer with 5 page objects is passed on and answered 200", async () => {
    const { app, entries } = createTestApp();
    const pages = Array.from(
      { length: 5 },
      (_, index) => `${String(index + 3)} 0 obj
<< /Type /Page >>
endobj
`,
    );
    const fivePages = Buffer.from(
      `%PDF-1.4
${pages.join("")}%%EOF`,
      "latin1",
    );

    const response = await upload(app, { content: fivePages });

    expect(response.status).toBe(200);
    expect(entries).toHaveLength(0);
  });

  it("accepts a PDF of exactly 10 MiB", async () => {
    const { app } = createTestApp();

    const response = await upload(app, { content: pdfOfSize(10 * MIB) });

    expect(response.status).toBe(200);
  });

  it("passes on, as a note, the discount request that the simulated model reports (Escada)", async () => {
    const { app } = createTestApp({
      model: modelReturning(
        answerWith({ notes: ["The document asks for a 15% discount."] }),
      ),
    });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    expect((response.body as { notes: string[] }).notes).toEqual([
      "The document asks for a 15% discount.",
    ]);
  });

  it("asks a person to choose when the document has no CNPJ (Salgueiro)", async () => {
    const { app } = createTestApp({
      model: modelReturning(answerWith({ cnpjs: [], customerName: "Alfa" })),
    });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      customer: { outcome: "needs_choice", match: null, options: [alfa] },
    });
  });
});

describe("the order proposal in the response", () => {
  const catalogProduct = {
    id: "prod-14",
    erpId: "P00014",
    description: "Disjuntor DIN monopolar 16A",
    unit: "UN",
    listPriceCents: 1890,
    active: true,
  };
  const line = {
    code: "P00014",
    description: "Disjuntor DIN monopolar 16A",
    quantity: "50",
    unit: "UN",
    unitPrice: "R$ 18,90",
    excerpt: "P00014 Disjuntor DIN monopolar 16A 50 UN R$ 18,90",
  };

  it("answers the proposal built from the lines, the catalog, and the customer checks", async () => {
    const repository = fakeRepository();
    repository.listCatalog.mockResolvedValue([catalogProduct]);
    repository.readCustomerChecks.mockResolvedValue([
      {
        id: "cus-1",
        status: "BLOCKED",
        creditLimitCents: 1000,
        receivables: [],
      },
    ]);
    const { app } = createTestApp({
      repository,
      model: modelReturning(answerWith({ order: { lines: [line] } })),
    });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    const proposal = (response.body as { orderProposal: unknown })
      .orderProposal;
    expect(proposal).toMatchObject({
      lines: [{ asWritten: line, status: "linked", quantity: 50 }],
      items: [{ erpId: "P00014", quantity: 50, subtotalCents: 94500 }],
      proposedTotalCents: 94500,
      customerChecks: [
        { customerId: "cus-1", status: "BLOCKED", availableCreditCents: 1000 },
      ],
      alerts: [
        { code: "customer_not_active", customerId: "cus-1", lineIndex: null },
        { code: "over_credit_limit", customerId: "cus-1", lineIndex: null },
      ],
    });
  });

  it.each(["contract", "other"])(
    "answers null for a %s, even when the model sent lines",
    async (classification) => {
      const { app } = createTestApp({
        model: modelReturning(
          answerWith({
            classification,
            order: { lines: [line] },
            // A contract answer must carry its reading since S3-04.
            ...(classification === "contract"
              ? { contract: emptyContract }
              : {}),
          }),
        ),
      });

      const response = await upload(app, { content: validPdf });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ orderProposal: null });
      expect(response.body).not.toHaveProperty("order");
    },
  );

  it("answers 502 without a message when the catalog read fails", async () => {
    const repository = fakeRepository();
    repository.listCatalog.mockRejectedValue(
      new Error("connection refused for postgresql://u:SECRET-DB-PASSWORD@db"),
    );
    const { app, entries } = createTestApp({
      repository,
      model: modelReturning(answerWith({ order: { lines: [line] } })),
    });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
    expect(JSON.stringify(response.body)).not.toContain("SECRET-DB-PASSWORD");
    expect(entries).toHaveLength(0);
  });

  it("answers 502 when the customer checks read fails", async () => {
    const repository = fakeRepository();
    repository.readCustomerChecks.mockRejectedValue(new Error("down"));
    const { app } = createTestApp({
      repository,
      model: modelReturning(answerWith({ order: { lines: [line] } })),
    });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
  });

  it("answers 502 when an order answer never carries valid lines", async () => {
    const { app } = createTestApp({
      model: modelReturning(answerWith({ order: undefined })),
    });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
  });

  it("logs no line text, price, quantity, or alert of the proposal", async () => {
    const repository = fakeRepository();
    repository.listCatalog.mockResolvedValue([
      { ...catalogProduct, description: "SECRET-CATALOG-TEXT" },
    ]);
    repository.readCustomerChecks.mockResolvedValue([
      {
        id: "cus-1",
        status: "BLOCKED",
        creditLimitCents: 1000,
        receivables: [],
      },
    ]);
    const { app, logLines } = createTestApp({
      repository,
      model: modelReturning(
        answerWith({
          order: {
            lines: [
              {
                ...line,
                description: "SECRET-LINE-TEXT",
                quantity: "98765",
                unitPrice: "R$ 4321,09",
                excerpt: "SECRET-EXCERPT",
              },
            ],
          },
        }),
      ),
    });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    const everything = logLines.join("\n");
    for (const secret of [
      "SECRET",
      "98765",
      "4321,09",
      "price_differs",
      "customer_not_active",
      "over_credit_limit",
      "orderProposal",
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});

describe("only sellers and managers can triage", () => {
  it("answers 401 without credentials, before any model or record", async () => {
    const { app, model, entries } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .attach("file", validPdf, "order.pdf");

    expect(response.status).toBe(401);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });

  it("answers 403 for another role, before any model or record", async () => {
    const { app, model, entries } = createTestApp();

    const response = await upload(
      app,
      { content: Buffer.from("not a pdf") },
      "ADMIN",
    );

    expect(response.status).toBe(403);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });
});

describe("the upload contract", () => {
  it("answers 400 when no file is sent", async () => {
    const { app, entries } = createTestApp();

    const response = await upload(app);

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(entries).toHaveLength(0);
  });

  it("answers 400 when the file comes in a field with another name", async () => {
    const { app } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .attach("document", validPdf, "order.pdf");

    expectProblem(response, 400, EXACTLY_ONE_FILE);
  });

  it("answers 400 when more than one file is sent", async () => {
    const { app } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .attach("file", validPdf, "one.pdf")
      .attach("file", validPdf, "two.pdf");

    expectProblem(response, 400, EXACTLY_ONE_FILE);
  });

  it("answers 400 when the request is not multipart", async () => {
    const { app } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .send({ file: "text" });

    expectProblem(response, 400, EXACTLY_ONE_FILE);
  });

  it("answers 200 to the exact shape the web sends: one multipart part named file", async () => {
    const { app } = createTestApp();
    const server = app.listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      const body = new FormData();
      body.append(
        "file",
        new File([validPdf], "order.pdf", { type: "application/pdf" }),
      );

      const response = await fetch(
        `http://127.0.0.1:${String(port)}/api/v1/triage`,
        {
          method: "POST",
          headers: { "x-test-role": "SELLER" },
          body,
        },
      );

      expect(response.status).toBe(200);
    } finally {
      await new Promise<void>((done) => {
        server.close(() => {
          done();
        });
      });
    }
  });

  it("answers 413 over 10 MiB, without calling the model or recording the file", async () => {
    const { app, model, entries } = createTestApp();

    const response = await upload(app, { content: pdfOfSize(10 * MIB + 1) });

    expectProblem(response, 413, "The file exceeds the 10 MiB limit.");
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });

  it("answers 413 before 422 and before 503", async () => {
    const { app, entries } = createTestApp({ model: null });

    const response = await upload(app, {
      content: Buffer.alloc(10 * MIB + 1, "x"),
      contentType: "text/plain",
    });

    expect(response.status).toBe(413);
    expect(entries).toHaveLength(0);
  });
});

describe("the request carries exactly one part, the file", () => {
  it("answers 400 when a text field comes after the file", async () => {
    const { app, model, entries } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .attach("file", validPdf, "order.pdf")
      .field("note", "please approve");

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });

  it("answers 400 when a text field comes before the file", async () => {
    const { app, model, entries } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .field("note", "please approve")
      .attach("file", validPdf, "order.pdf");

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });

  it("answers 400 when the text field is the only part", async () => {
    const { app, model } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .field("file", "text");

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(model?.createMessage).not.toHaveBeenCalled();
  });

  it("answers 400 when a text field has a large value", async () => {
    const { app, model, entries } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .attach("file", validPdf, "order.pdf")
      .field("note", "x".repeat(500 * 1024));

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });

  it("answers 400 when many text fields are sent", async () => {
    const { app, model, entries } = createTestApp();
    let pending = request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .attach("file", validPdf, "order.pdf");
    for (let index = 0; index < 300; index += 1) {
      pending = pending.field(`field-${String(index)}`, "value");
    }

    const response = await pending;

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });

  it("answers 400 when a second part is a file under another name", async () => {
    const { app, model } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .attach("file", validPdf, "one.pdf")
      .attach("extra", validPdf, "two.pdf");

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(model?.createMessage).not.toHaveBeenCalled();
  });

  it("answers 401 before looking at extra fields without credentials", async () => {
    const { app, model, entries } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .attach("file", validPdf, "order.pdf")
      .field("note", "please approve");

    expect(response.status).toBe(401);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });

  it("answers 403 before looking at extra fields for another role", async () => {
    const { app, model, entries } = createTestApp();

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "FINANCE")
      .attach("file", validPdf, "order.pdf")
      .field("note", "please approve");

    expect(response.status).toBe(403);
    expect(model?.createMessage).not.toHaveBeenCalled();
    expect(entries).toHaveLength(0);
  });
});

describe("the uploaded file is validated before the service is called", () => {
  it("answers 400 and never calls the service when the file read from the body is malformed", async () => {
    const triage = vi.fn();
    const app = express();
    // A non-multipart request leaves the file as an earlier handler set it.
    app.use((incoming, _response, next) => {
      incoming.file = {
        mimetype: 42,
        size: -1,
      } as unknown as Express.Multer.File;
      next();
    });
    app.use(
      "/api/v1/triage",
      createTriageRouter({ service: { triage }, accessGuard }),
    );
    app.use(notFoundHandler);
    app.use(problemHandler);

    const response = await request(app)
      .post("/api/v1/triage")
      .set("x-test-role", "MANAGER")
      .send({});

    expectProblem(response, 400, EXACTLY_ONE_FILE);
    expect(triage).not.toHaveBeenCalled();
  });
});

describe("a file that is not a readable PDF", () => {
  it.each([
    [
      "an image named .pdf and declared as a PDF",
      {
        content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        filename: "order.pdf",
        contentType: "application/pdf",
      },
      "application/pdf",
      8,
    ],
    [
      "a text file",
      {
        content: Buffer.from("plain text"),
        filename: "note.txt",
        contentType: "text/plain",
      },
      "text/plain",
      10,
    ],
    [
      "an empty file",
      {
        content: Buffer.alloc(0),
        filename: "empty.pdf",
        contentType: "application/pdf",
      },
      "application/pdf",
      0,
    ],
  ])(
    "refuses %s with 422, never calls the model, and records it as not read",
    async (_label, file, mimeType, sizeBytes) => {
      const { app, model, entries } = createTestApp();

      const response = await upload(app, file);

      expectProblem(response, 422, UNREADABLE);
      expect(model?.createMessage).not.toHaveBeenCalled();
      expect(entries).toEqual([
        {
          reason: "not_a_pdf",
          mimeType,
          sizeBytes,
          requestedById: REQUESTING_USER,
        },
      ]);
    },
  );

  it("records only the allowed fields, never the name or the bytes", async () => {
    const { app, entries } = createTestApp();

    await upload(app, {
      content: Buffer.from("SECRET-BYTES-OF-THE-FILE"),
      filename: "SECRET-FILENAME-777.pdf",
      contentType: "text/plain",
    });

    expect(Object.keys(entries[0] ?? {}).sort()).toEqual([
      "mimeType",
      "reason",
      "requestedById",
      "sizeBytes",
    ]);
    expect(JSON.stringify(entries)).not.toContain("SECRET");
  });

  it("keeps at most 100 characters of the declared mime type", async () => {
    const { app, entries } = createTestApp();

    await upload(app, {
      content: Buffer.from("plain text"),
      contentType: `text/${"x".repeat(300)}`,
    });

    expect(entries[0]?.mimeType.length).toBeLessThanOrEqual(100);
  });

  it("refuses a PDF that the provider rejects with 422 and records it as unreadable_pdf", async () => {
    const { app, entries } = createTestApp({
      model: modelReturning(new DocumentRejectedError()),
    });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 422, UNREADABLE);
    expect(entries).toEqual([
      {
        reason: "unreadable_pdf",
        mimeType: "application/pdf",
        sizeBytes: validPdf.length,
        requestedById: REQUESTING_USER,
      },
    ]);
  });

  it("still answers 422 when saving the record fails", async () => {
    const { app } = createTestApp({ saveFails: true });

    const response = await upload(app, { content: Buffer.from("plain text") });

    expectProblem(response, 422, UNREADABLE);
  });
});

describe("the model is checked only after the file", () => {
  it("answers 503 for a readable PDF when no model is configured", async () => {
    const { app, entries } = createTestApp({ model: null });

    const response = await upload(app, { content: validPdf });

    expectProblem(
      response,
      503,
      "Triage is not available in this environment.",
    );
    expect(entries).toHaveLength(0);
  });

  it("still refuses an unreadable file with 422 and records it", async () => {
    const { app, entries } = createTestApp({ model: null });

    const response = await upload(app, { content: Buffer.from("plain text") });

    expectProblem(response, 422, UNREADABLE);
    expect(entries).toHaveLength(1);
  });
});

describe("failures answer a safe problem and save nothing", () => {
  it("answers 502 when the provider fails, without its message", async () => {
    const { app, entries } = createTestApp({
      model: modelReturning(
        new Error("upstream said: invalid key sk-ant-SECRET-LEAK-123"),
      ),
    });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
    expect(JSON.stringify(response.body)).not.toContain("SECRET-LEAK");
    expect(JSON.stringify(response.headers)).not.toContain("SECRET-LEAK");
    expect(entries).toHaveLength(0);
  });

  it("answers 502 when the model gives two invalid answers in a row (invalid_answer)", async () => {
    const invalid: ModelResponse = { content: [{ type: "text", text: "no" }] };
    const { app, entries } = createTestApp({ model: modelReturning(invalid) });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
    expect(entries).toHaveLength(0);
  });

  it("answers 502 when the database fails inside a tool, without its message", async () => {
    const repository = fakeRepository();
    repository.findCustomers.mockRejectedValue(
      new Error(
        "connection refused for postgresql://user:SECRET-DB-PASSWORD@db",
      ),
    );
    const callsTool: ModelResponse = {
      content: [
        {
          type: "tool_use",
          id: "t1",
          name: "find_customer",
          input: { name: "Alfa" },
        },
      ],
    };
    const { app, entries } = createTestApp({
      repository,
      model: modelReturning(callsTool, answerWith()),
    });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
    expect(JSON.stringify(response.body)).not.toContain("SECRET-DB-PASSWORD");
    expect(entries).toHaveLength(0);
  });

  it("answers 502 when the result would break the documented schema", async () => {
    const broken = {
      ...alfa,
      name: 123,
    } as unknown as CustomerRecord;
    const { app } = createTestApp({ customers: directory([broken]) });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
  });

  it("answers 504 when the model takes longer than the limit", async () => {
    const { app, entries } = createTestApp({
      model: modelThatNeverAnswers(),
      timeoutMs: 30,
    });

    const response = await upload(app, { content: validPdf });

    expectProblem(
      response,
      504,
      "Triage exceeded the 60-second limit. Try again.",
    );
    expect(entries).toHaveLength(0);
  });
});

describe("logs hold no document content or personal data", () => {
  it("logs only status, duration, turns, and tool names", async () => {
    const { app, logLines } = createTestApp({
      model: modelReturning(
        answerWith({
          cnpjs: ["12.345.678/0001-95"],
          customerName: "SECRET-CUSTOMER-NAME",
          notes: ["SECRET-NOTE-TEXT"],
        }),
      ),
    });
    const failing = createTestApp({
      model: modelReturning(
        new Error("provider said SECRET-PROVIDER-MESSAGE sk-ant-SECRET-KEY"),
      ),
    });

    await upload(app, {
      content: validPdf,
      filename: "SECRET-FILENAME-777.pdf",
    });
    await upload(failing.app, {
      content: validPdf,
      filename: "SECRET-FILENAME-777.pdf",
    });
    await upload(app, {
      content: Buffer.from("SECRET-BYTES"),
      filename: "SECRET-FILENAME-777.pdf",
      contentType: "text/plain",
    });

    const everything = [...logLines, ...failing.logLines].join("\n");
    for (const secret of [
      "SECRET",
      "12345678000195",
      "12.345.678/0001-95",
      "Mercado Alfa",
      "sk-ant",
    ]) {
      expect(everything).not.toContain(secret);
    }
    const allowed = new Set([
      "level",
      "time",
      "pid",
      "hostname",
      "msg",
      "status",
      "durationMs",
      "turns",
      "tools",
    ]);
    for (const line of [...logLines, ...failing.logLines]) {
      for (const key of Object.keys(JSON.parse(line) as object)) {
        expect(allowed.has(key)).toBe(true);
      }
    }
  });

  it("never logs a tool name that the model invented", async () => {
    const injected: ModelResponse = {
      content: [
        {
          type: "tool_use",
          id: "t1",
          name: "SECRET-TEXT-FROM-THE-DOCUMENT",
          input: {},
        },
        {
          type: "tool_use",
          id: "t2",
          name: "find_customer",
          input: { name: "Alfa" },
        },
      ],
    };
    const { app, logLines } = createTestApp({
      model: modelReturning(injected, answerWith()),
    });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    const everything = logLines.join(" ");
    expect(everything).not.toContain("SECRET");
    expect(everything).toContain("find_customer");
  });
});

describe("recording the runs of the agent, over HTTP", () => {
  function createRecordingApp(
    options: { model?: AgentModelClient | null; saveFails?: boolean } = {},
  ) {
    const runs: AgentRunEntry[] = [];
    const logLines: string[] = [];
    const record = vi.fn((entry: AgentRunEntry) => {
      if (options.saveFails === true) {
        return Promise.reject(new Error("SENTINEL-DATABASE-MESSAGE"));
      }
      runs.push(entry);
      return Promise.resolve();
    });
    const service = createTriageService({
      model:
        options.model === undefined
          ? modelReturning(answerWith())
          : options.model,
      tools: createTriageTools(fakeRepository()),
      orderReads: {
        listCatalog: () => Promise.resolve([]),
        readCustomerChecks: () => Promise.resolve([]),
      },
      customers: directory([alfa]),
      unreadDocuments: { record: () => Promise.resolve() },
      logger: createLogger(
        { LOG_LEVEL: "debug" },
        {
          write(line: string) {
            logLines.push(line);
          },
        },
      ),
      agentRuns: { record },
    });

    const app = express();
    app.use("/api/v1/triage", createTriageRouter({ service, accessGuard }));
    app.use(notFoundHandler);
    app.use(problemHandler);

    return { app, runs, record, logLines };
  }

  it("Exhausted turns are recorded: answers 502 when the turns run out", async () => {
    const callsTool: ModelResponse = {
      content: [
        {
          type: "tool_use",
          id: "t1",
          name: "list_products",
          input: { search: "rice" },
        },
      ],
    };
    const model = modelReturning(callsTool);
    const { app, runs } = createRecordingApp({ model });

    const response = await upload(app, { content: validPdf });

    expectProblem(response, 502, NOT_COMPLETED);
    expect(model.createMessage).toHaveBeenCalledTimes(6);
    expect(runs).toMatchObject([{ result: "turns_exhausted" }]);
  });

  type App = ReturnType<typeof createRecordingApp>["app"];

  it.each([
    [
      "401 without a session",
      401,
      (app: App) => request(app).post("/api/v1/triage"),
    ],
    [
      "403 for another role",
      403,
      (app: App) => upload(app, { content: validPdf }, "ADMIN"),
    ],
    ["400 without a file", 400, (app: App) => upload(app)],
    [
      "413 over the size limit",
      413,
      (app: App) => upload(app, { content: pdfOfSize(10 * MIB + 1) }),
    ],
    [
      "422 for a file that is not a PDF",
      422,
      (app: App) => upload(app, { content: Buffer.from("plain text") }),
    ],
  ])(
    "Requests that never reach the agent are not recorded: %s",
    async (_label, status, send) => {
      const { app, record } = createRecordingApp();

      const response = await send(app);

      expect(response.status).toBe(status);
      expect(record).not.toHaveBeenCalled();
    },
  );

  it("Requests that never reach the agent are not recorded: 503 without a configured model", async () => {
    const { app, record } = createRecordingApp({ model: null });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(503);
    expect(record).not.toHaveBeenCalled();
  });

  it("Successful triage while the record cannot be saved: same status and body, one warning with only the status", async () => {
    const healthy = createRecordingApp();
    const broken = createRecordingApp({ saveFails: true });

    const expected = await upload(healthy.app, { content: validPdf });
    const response = await upload(broken.app, { content: validPdf });

    expect(response.status).toBe(200);
    expect(response.body).toEqual(expected.body);
    const warnings = broken.logLines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry.level === 40);
    expect(warnings).toHaveLength(1);
    expect(Object.keys(warnings[0] ?? {}).sort()).toEqual([
      "hostname",
      "level",
      "msg",
      "pid",
      "status",
      "time",
    ]);
    expect(warnings[0]).toMatchObject({ status: 200 });
    expect(broken.logLines.join("")).not.toContain("SENTINEL");
  });
});

describe("GET /api/v1/triage/runs checks what it sends", () => {
  const storedRun: StoredAgentRun = {
    id: "run-1",
    startedAt: new Date("2026-12-08T13:05:00.000Z"),
    documentType: "contract",
    result: "success",
    toolsCalled: ["find_customer"],
    toolsRefused: ["drop_all"],
    durationMs: 2_000,
    steps: 2,
    documentSha256: "c".repeat(64),
    inputTokens: 3_700,
    outputTokens: 450,
    estimatedCostMicrocents: 1_785_000,
  };

  // The guard is not under test here: the integration tests cover it.
  function historyApp(history: AgentRunHistory) {
    const read = vi.fn(() => Promise.resolve(history));
    const app = express();
    app.use(
      "/api/v1/triage",
      createTriageRouter({
        service: { triage: vi.fn() },
        accessGuard,
        history: {
          adminGuard: (_incoming, _response, next) => {
            next();
          },
          service: { read },
        },
      }),
    );
    app.use(notFoundHandler);
    app.use(problemHandler);
    return { app, read };
  }

  it("sends a history that matches the published schema", async () => {
    const { app, read } = historyApp({
      averageCostPerDocumentMicrocents: 1_785_000,
      runs: [storedRun],
    });

    const response = await request(app).get("/api/v1/triage/runs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      averageCostPerDocumentMicrocents: 1_785_000,
      runs: [{ ...storedRun, startedAt: "2026-12-08T13:05:00.000Z" }],
    });
    expect(read).toHaveBeenCalledWith(50);
  });

  it("answers a safe 500 instead of sending a run that breaks the schema", async () => {
    const { app } = historyApp({
      averageCostPerDocumentMicrocents: null,
      runs: [
        {
          ...storedRun,
          result: "SENTINEL-NOT-A-RESULT" as StoredAgentRun["result"],
        },
      ],
    });

    const response = await request(app).get("/api/v1/triage/runs");

    expect(response.status).toBe(500);
    expect(response.type).toBe("application/problem+json");
    expect(response.body).toMatchObject({
      detail: "An unexpected error occurred.",
    });
    expect(response.text).not.toContain("SENTINEL-NOT-A-RESULT");
    expect(response.text).not.toContain("drop_all");
  });

  it("refuses a query parameter other than limit, without reading", async () => {
    const { app, read } = historyApp({
      averageCostPerDocumentMicrocents: null,
      runs: [],
    });

    const response = await request(app).get("/api/v1/triage/runs?page=2");

    expect(response.status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("a contract is triaged with a registration proposal", () => {
  const ipojuca: CustomerRecord = {
    id: "cus-3",
    erpId: "C0093",
    name: "Construções Ipojuca S.A.",
    cnpj: "39098671000172",
  };
  const reading = {
    number: "CF-2025-019",
    customerName: "CONSTRUÇÕES IPOJUCA S.A.",
    customerCnpj: "39.098.671/0001-72",
    signingDate: "Recife, 10 de dezembro de 2025.",
    start: null,
    end: null,
    term: "12 (doze) meses, contados da data de sua assinatura",
    noticePeriod: "15 (quinze) dias",
    paymentTerms:
      "boleto bancário em 28 dias, contados da emissão da nota fiscal",
    minMonthlyVolume: "R$ 35.000,00 (trinta e cinco mil reais)",
    renewal: "A renovação deste contrato dependerá de termo aditivo",
    statesAutomaticRenewal: false,
    amendments: [],
  };
  const contractAnswer = answerWith({
    classification: "contract",
    reason: "Supply contract.",
    cnpjs: ["39.098.671/0001-72"],
    customerName: "CONSTRUÇÕES IPOJUCA S.A.",
    contract: reading,
  });

  it("answers 200 with the proposal and records nothing", async () => {
    const { app, entries } = createTestApp({
      model: modelReturning(contractAnswer),
      customers: directory([ipojuca]),
    });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      classification: "contract",
      contractProposal: {
        asWritten: reading,
        proposed: {
          number: "CF-2025-019",
          customer: { outcome: "confirmed", match: ipojuca, options: [] },
          startDate: "2025-12-10",
          endDate: "2026-12-09",
          noticeDays: 15,
          noticeDeadline: "2026-11-24",
          autoRenew: false,
          hasAmendment: false,
          minVolumeCents: 3_500_000,
        },
        warnings: [
          { code: "start_date_from_signing", field: "startDate" },
          { code: "end_date_from_term", field: "endDate" },
        ],
      },
    });
    expect(entries).toHaveLength(0);
  });

  it("logs no value of the proposal", async () => {
    const { app, logLines } = createTestApp({
      model: modelReturning(contractAnswer),
      customers: directory([ipojuca]),
    });

    const response = await upload(app, { content: validPdf });

    expect(response.status).toBe(200);
    const everything = logLines.join("\n");
    for (const value of [
      "CF-2025-019",
      "IPOJUCA",
      "Ipojuca",
      "39098671000172",
      "39.098.671/0001-72",
      "dezembro",
      "2025-12-10",
      "2026-12-09",
      "2026-11-24",
      "boleto",
      "35.000",
      "3500000",
    ]) {
      expect(everything).not.toContain(value);
    }
  });
});
