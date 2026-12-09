import { createHash, randomBytes, randomUUID } from "node:crypto";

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
  csvLines,
  download,
  expectProblem,
  fileNameOf,
} from "../../tests/support/csv-download.js";
import {
  customerData,
  orderData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { OrderStatus, Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Change s3-12-csv-export: the order export follows "My orders". Invented data
// that exists only inside the isolated test database and app.
const EXPORT = "/api/v1/orders/mine/export";
const HEADER =
  "Número no ERP;Código do cliente;Nome do cliente;Data de criação;Situação;Total";
const NOON_IN_RECIFE = "2026-12-04T15:00:00.000Z";

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;
let currentTime = new Date(NOON_IN_RECIFE);

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  // The ERP service is an external boundary and is never called here.
  const erpSyncService = {
    startRun: vi.fn(),
    getStatus: vi.fn(),
    listRuns: vi.fn(),
    recoverInterruptedRuns: vi.fn(),
    waitForIdle: vi.fn(),
  } as unknown as ErpSyncService;
  app = createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    erpSyncService,
    now: () => currentTime,
  });
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  currentTime = new Date(NOON_IN_RECIFE);
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers", "products" CASCADE',
  );
});

async function createUser(role: Role) {
  const user = await testDatabase.database.user.create({
    data: userData({ role }),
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

type TestUser = Awaited<ReturnType<typeof createUser>>;

function createCustomer(
  sellerId: string,
  overrides: { erpId?: string; name?: string } = {},
) {
  return testDatabase.database.customer.create({
    data: customerData({ sellerId, ...overrides }),
  });
}

interface OrderArrangement {
  status?: OrderStatus;
  totalCents?: number;
  erpTotalCents?: number | null;
  erpOrderNumber?: number | null;
  createdAt?: Date;
}

// Saved state is arranged directly, as in the "My orders" tests.
function createOrder(
  owner: TestUser,
  customerId: string,
  order: OrderArrangement = {},
) {
  return testDatabase.database.order.create({
    data: {
      ...orderData({ sendKey: randomUUID(), totalCents: 0 }),
      customerId,
      createdById: owner.id,
      sellerId: owner.id,
      ...order,
    },
  });
}

// Many orders in one statement, one minute apart, the first one oldest.
function createManyOrders(owner: TestUser, customerId: string, count: number) {
  const start = Date.parse("2026-01-01T12:00:00.000Z");
  return testDatabase.database.order.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      ...orderData({ sendKey: randomUUID(), totalCents: 0 }),
      customerId,
      createdById: owner.id,
      sellerId: owner.id,
      erpOrderNumber: index + 1,
      createdAt: new Date(start + index * 60_000),
    })),
  });
}

function exportOrders(
  user: TestUser | null,
  query: Record<string, string> = {},
) {
  const test = request(app).get(EXPORT).query(query);
  return download(user ? test.set("Authorization", user.authorization) : test);
}

function field(lines: string[], index: number): string[] {
  return lines.slice(1).map((line) => line.split(";")[index] ?? "");
}

describe("order export access", () => {
  it("answers 401 without a session", async () => {
    expectProblem(await exportOrders(null), 401);
  });

  it.each(["FINANCE", "ADMIN"] as const)("answers 403 to %s", async (role) => {
    const user = await createUser(role);

    expectProblem(await exportOrders(user), 403);
  });

  it.each(["SELLER", "MANAGER"] as const)(
    "answers a CSV file to %s",
    async (role) => {
      const user = await createUser(role);

      expect(csvLines(await exportOrders(user))[0]).toBe(HEADER);
    },
  );

  it("is not read as an order ID", async () => {
    const seller = await createUser("SELLER");

    const file = await exportOrders(seller);

    expect(file.status).toBe(200);
  });
});

describe("order export scope and filters", () => {
  it("gives a seller only their own orders, newest first", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    await createOrder(seller, customer.id, {
      erpOrderNumber: 1,
      createdAt: new Date("2026-12-01T12:00:00.000Z"),
    });
    await createOrder(seller, customer.id, {
      erpOrderNumber: 2,
      createdAt: new Date("2026-12-02T12:00:00.000Z"),
    });
    // Same portfolio customer, created by someone else.
    await createOrder(otherSeller, customer.id, { erpOrderNumber: 3 });

    const lines = csvLines(await exportOrders(seller));

    expect(field(lines, 0)).toEqual(["2", "1"]);
  });

  it("filters by customer", async () => {
    const seller = await createUser("SELLER");
    const first = await createCustomer(seller.id);
    const second = await createCustomer(seller.id);
    await createOrder(seller, first.id, { erpOrderNumber: 1 });
    await createOrder(seller, second.id, { erpOrderNumber: 2 });

    const lines = csvLines(
      await exportOrders(seller, { customerId: second.id }),
    );

    expect(field(lines, 0)).toEqual(["2"]);
  });

  it("filters by status", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    await createOrder(manager, customer.id, { erpOrderNumber: 1 });
    await createOrder(manager, customer.id, {
      status: "SENT_TO_ERP",
      erpOrderNumber: 2,
    });

    const lines = csvLines(
      await exportOrders(manager, { status: "SENT_TO_ERP" }),
    );

    expect(field(lines, 0)).toEqual(["2"]);
  });

  it("rejects a cursor, since the file has no pages", async () => {
    const seller = await createUser("SELLER");

    expectProblem(await exportOrders(seller, { cursor: "abc" }), 400);
  });

  it("rejects an unknown status without a stack trace", async () => {
    const seller = await createUser("SELLER");

    expectProblem(await exportOrders(seller, { status: "UNKNOWN" }), 400);
  });

  it("writes the header only when nothing matches", async () => {
    const seller = await createUser("SELLER");

    expect(csvLines(await exportOrders(seller))).toEqual([HEADER]);
  });
});

describe("order export row limit", () => {
  it("cuts the file at 5,000 rows, newest first, and names it -incompleto", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    await createManyOrders(seller, customer.id, 5001);

    const file = await exportOrders(seller);
    const lines = csvLines(file);

    expect(lines).toHaveLength(5001);
    // The oldest order, number 1, is the one left out.
    expect(field(lines, 0)[0]).toBe("5001");
    expect(field(lines, 0).at(-1)).toBe("2");
    expect(fileNameOf(file)).toBe("pedidos-2026-12-04-incompleto.csv");
  });

  it("keeps the plain name at exactly 5,000 rows", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    await createManyOrders(seller, customer.id, 5000);

    const file = await exportOrders(seller);

    expect(csvLines(file)).toHaveLength(5001);
    expect(fileNameOf(file)).toBe("pedidos-2026-12-04.csv");
  });

  it("applies the limit after the user's scope", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const otherCustomer = await createCustomer(otherSeller.id);
    await createManyOrders(otherSeller, otherCustomer.id, 5001);
    const customer = await createCustomer(seller.id);
    await createOrder(seller, customer.id, { erpOrderNumber: 77 });

    const file = await exportOrders(seller);

    expect(field(csvLines(file), 0)).toEqual(["77"]);
    expect(fileNameOf(file)).toBe("pedidos-2026-12-04.csv");
  });
});

describe("order export file", () => {
  it("names the file with the day in America/Recife and is not cached", async () => {
    // 22:30 on 2026-12-09 in Recife, already 2026-12-10 in UTC.
    currentTime = new Date("2026-12-10T01:30:00.000Z");
    const seller = await createUser("SELLER");

    const file = await exportOrders(seller);

    expect(fileNameOf(file)).toBe("pedidos-2026-12-09.csv");
    expect(file.headers["cache-control"]).toBe("no-store");
  });

  it("writes ERP number, customer, date, status label and the ERP total in reais", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id, {
      erpId: "C0001",
      name: "Construtora Maracatu Ltda",
    });
    await createOrder(seller, customer.id, {
      status: "SENT_TO_ERP",
      erpOrderNumber: 40123,
      totalCents: 999,
      erpTotalCents: 1_250_000,
      createdAt: new Date("2026-12-04T15:00:00.000Z"),
    });

    const lines = csvLines(await exportOrders(seller));

    expect(lines).toEqual([
      HEADER,
      "40123;C0001;Construtora Maracatu Ltda;04/12/2026;Enviado ao ERP;12.500,00",
    ]);
  });

  it("writes a draft with an empty ERP number and its total with cents", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id, {
      erpId: "C0002",
      name: "Padaria Frevo Ltda",
    });
    await createOrder(seller, customer.id, {
      totalCents: 1050,
      createdAt: new Date("2026-12-03T15:00:00.000Z"),
    });

    const lines = csvLines(await exportOrders(seller));

    expect(lines[1]).toBe(
      ";C0002;Padaria Frevo Ltda;03/12/2026;Rascunho;10,50",
    );
  });

  it("writes the creation date as the day in America/Recife", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    // 23:00 on 2026-12-04 in Recife.
    await createOrder(seller, customer.id, {
      createdAt: new Date("2026-12-05T02:00:00.000Z"),
    });

    const lines = csvLines(await exportOrders(seller));

    expect(field(lines, 3)).toEqual(["04/12/2026"]);
  });

  it("writes every status as the screen labels it, never the code", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const statuses: [OrderStatus, string][] = [
      ["DRAFT", "Rascunho"],
      ["SENDING", "Enviando"],
      ["SENT_TO_ERP", "Enviado ao ERP"],
      ["SEND_ERROR", "Erro de envio"],
      ["CREDIT_BLOCKED", "Crédito bloqueado"],
      ["AWAITING_FINANCE", "Aguardando financeiro"],
      ["APPROVED", "Aprovado"],
      ["REJECTED", "Recusado"],
    ];
    // Created one day apart, the first one newest.
    for (const [index, [status]] of statuses.entries()) {
      await createOrder(seller, customer.id, {
        status,
        createdAt: new Date(Date.UTC(2026, 11, 20 - index, 15)),
      });
    }

    const lines = csvLines(await exportOrders(seller));

    expect(field(lines, 4)).toEqual(statuses.map(([, label]) => label));
    expect(lines.slice(1).join("\n")).not.toMatch(
      /DRAFT|SENDING|SENT_TO_ERP|SEND_ERROR|CREDIT_BLOCKED|AWAITING_FINANCE|APPROVED|REJECTED/,
    );
  });

  it("guards and quotes a customer name starting with =", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id, {
      erpId: "C0003",
      name: '=HYPERLINK("http://example.test")',
    });
    await createOrder(seller, customer.id, {
      totalCents: 100_000,
      createdAt: new Date("2026-12-04T15:00:00.000Z"),
    });

    const lines = csvLines(await exportOrders(seller));

    expect(lines[1]).toBe(
      ';C0003;"\'=HYPERLINK(""http://example.test"")";04/12/2026;Rascunho;1.000,00',
    );
  });
});
