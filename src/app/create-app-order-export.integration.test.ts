import { createHash, randomBytes, randomUUID } from "node:crypto";

import ExcelJS from "exceljs";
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
  customerData,
  orderData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import {
  columnOf,
  download,
  expectProblem,
  fileNameOf,
  openSheet,
  rowsOf,
} from "../../tests/support/xlsx-download.js";
import {
  FIRST_DATA_ROW,
  HEADER_ROW,
} from "../shared/spreadsheet/spreadsheet.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { OrderStatus, Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Change s3-12-csv-export: the order export follows "My orders". Second
// version: an Excel file, read back with the library that writes it.
// Invented data that exists only inside the isolated test database and app.
const EXPORT = "/api/v1/orders/mine/export";
const HEADER = [
  "Número no ERP",
  "Código do cliente",
  "Nome do cliente",
  "Data de criação",
  "Situação *",
  "Total (R$)",
];
const NUMBER = 1;
const NAME = 3;
const DATE = 4;
const STATUS = 5;
const TOTAL = 6;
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

async function exportedSheet(
  user: TestUser,
  query: Record<string, string> = {},
) {
  return openSheet(await exportOrders(user, query));
}

describe("order export access", () => {
  it("answers 401 without a session", async () => {
    expectProblem(await exportOrders(null), 401);
  });

  it("answers 403 to ADMIN", async () => {
    const user = await createUser("ADMIN");

    expectProblem(await exportOrders(user), 403);
  });

  // FINANCE reads "My orders" since s3-08, so it exports the same list.
  it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
    "answers an Excel file to %s",
    async (role) => {
      const user = await createUser(role);

      expect(rowsOf(await exportedSheet(user))[0]).toEqual(HEADER);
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

    const sheet = await exportedSheet(seller);

    expect(columnOf(sheet, NUMBER)).toEqual([2, 1]);
  });

  it("filters by customer", async () => {
    const seller = await createUser("SELLER");
    const first = await createCustomer(seller.id);
    const second = await createCustomer(seller.id);
    await createOrder(seller, first.id, { erpOrderNumber: 1 });
    await createOrder(seller, second.id, { erpOrderNumber: 2 });

    const sheet = await exportedSheet(seller, { customerId: second.id });

    expect(columnOf(sheet, NUMBER)).toEqual([2]);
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

    const sheet = await exportedSheet(manager, { status: "SENT_TO_ERP" });

    expect(columnOf(sheet, NUMBER)).toEqual([2]);
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "gives %s the orders of every seller",
    async (role) => {
      const user = await createUser(role);
      const first = await createUser("SELLER");
      const second = await createUser("SELLER");
      await createOrder(first, (await createCustomer(first.id)).id, {
        erpOrderNumber: 1,
        createdAt: new Date("2026-12-01T12:00:00.000Z"),
      });
      await createOrder(second, (await createCustomer(second.id)).id, {
        erpOrderNumber: 2,
        createdAt: new Date("2026-12-02T12:00:00.000Z"),
      });

      const sheet = await exportedSheet(user);

      expect(columnOf(sheet, NUMBER)).toEqual([2, 1]);
    },
  );

  it.each(["MANAGER", "FINANCE"] as const)(
    "filters %s by seller, like the list",
    async (role) => {
      const user = await createUser(role);
      const first = await createUser("SELLER");
      const second = await createUser("SELLER");
      await createOrder(first, (await createCustomer(first.id)).id, {
        erpOrderNumber: 1,
      });
      await createOrder(second, (await createCustomer(second.id)).id, {
        erpOrderNumber: 2,
      });

      const sheet = await exportedSheet(user, { sellerId: second.id });

      expect(columnOf(sheet, NUMBER)).toEqual([2]);
    },
  );

  it("never lets a seller use sellerId to export another seller's orders", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    await createOrder(seller, (await createCustomer(seller.id)).id, {
      erpOrderNumber: 1,
    });
    await createOrder(otherSeller, (await createCustomer(otherSeller.id)).id, {
      erpOrderNumber: 2,
    });

    const sheet = await exportedSheet(seller, { sellerId: otherSeller.id });

    expect(rowsOf(sheet)).toEqual([HEADER]);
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

    expect(rowsOf(await exportedSheet(seller))).toEqual([HEADER]);
  });
});

describe("order export row limit", () => {
  it("cuts the file at 5,000 rows, newest first, and names it -incompleto", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    await createManyOrders(seller, customer.id, 5001);

    const file = await exportOrders(seller);
    const numbers = columnOf(await openSheet(file), NUMBER);

    expect(numbers).toHaveLength(5000);
    // The oldest order, number 1, is the one left out.
    expect(numbers[0]).toBe(5001);
    expect(numbers.at(-1)).toBe(2);
    expect(fileNameOf(file)).toBe("pedidos-2026-12-04-incompleto.xlsx");
  });

  it("keeps the plain name at exactly 5,000 rows", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    await createManyOrders(seller, customer.id, 5000);

    const file = await exportOrders(seller);

    expect(columnOf(await openSheet(file), NUMBER)).toHaveLength(5000);
    expect(fileNameOf(file)).toBe("pedidos-2026-12-04.xlsx");
  });

  it("applies the limit after the user's scope", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const otherCustomer = await createCustomer(otherSeller.id);
    await createManyOrders(otherSeller, otherCustomer.id, 5001);
    const customer = await createCustomer(seller.id);
    await createOrder(seller, customer.id, { erpOrderNumber: 77 });

    const file = await exportOrders(seller);

    expect(columnOf(await openSheet(file), NUMBER)).toEqual([77]);
    expect(fileNameOf(file)).toBe("pedidos-2026-12-04.xlsx");
  });
});

describe("order export file", () => {
  it("names the file with the day in America/Recife and is not cached", async () => {
    // 22:30 on 2026-12-09 in Recife, already 2026-12-10 in UTC.
    currentTime = new Date("2026-12-10T01:30:00.000Z");
    const seller = await createUser("SELLER");

    const file = await exportOrders(seller);

    expect(fileNameOf(file)).toBe("pedidos-2026-12-09.xlsx");
    expect(file.headers["cache-control"]).toBe("no-store");
  });

  it("holds one worksheet named Pedidos with a bold header", async () => {
    const seller = await createUser("SELLER");

    const sheet = await exportedSheet(seller);

    expect(sheet.name).toBe("Pedidos");
    for (let column = 1; column <= HEADER.length; column += 1) {
      expect(sheet.getCell(HEADER_ROW, column).font?.bold).toBe(true);
    }
  });

  it("writes ERP number, customer, date, status label and the ERP total with real types", async () => {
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

    const sheet = await exportedSheet(seller);

    expect(rowsOf(sheet)).toEqual([
      HEADER,
      [
        40123,
        "C0001",
        "Construtora Maracatu Ltda",
        new Date("2026-12-04T00:00:00.000Z"),
        "Enviado ao ERP",
        12_500,
      ],
    ]);
    expect(sheet.getCell(FIRST_DATA_ROW, NUMBER).type).toBe(
      ExcelJS.ValueType.Number,
    );
    expect(sheet.getCell(FIRST_DATA_ROW, 2).type).toBe(
      ExcelJS.ValueType.String,
    );
    expect(sheet.getCell(FIRST_DATA_ROW, NAME).type).toBe(
      ExcelJS.ValueType.String,
    );
    expect(sheet.getCell(FIRST_DATA_ROW, DATE).type).toBe(
      ExcelJS.ValueType.Date,
    );
    expect(sheet.getCell(FIRST_DATA_ROW, DATE).numFmt).toBe("dd/mm/yyyy");
    expect(sheet.getCell(FIRST_DATA_ROW, STATUS).type).toBe(
      ExcelJS.ValueType.String,
    );
    expect(sheet.getCell(FIRST_DATA_ROW, TOTAL).type).toBe(
      ExcelJS.ValueType.Number,
    );
    expect(sheet.getCell(FIRST_DATA_ROW, TOTAL).numFmt).toBe("#,##0.00");
  });

  it("writes a draft with a dash as its ERP number and its total with cents", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id, {
      erpId: "C0002",
      name: "Padaria Frevo Ltda",
    });
    await createOrder(seller, customer.id, {
      totalCents: 1050,
      createdAt: new Date("2026-12-03T15:00:00.000Z"),
    });

    const sheet = await exportedSheet(seller);

    expect(sheet.getCell(FIRST_DATA_ROW, NUMBER).value).toBe("—");
    expect(sheet.getCell(FIRST_DATA_ROW, STATUS).value).toBe("Rascunho");
    expect(sheet.getCell(FIRST_DATA_ROW, TOTAL).value).toBe(10.5);
    expect(sheet.getCell(FIRST_DATA_ROW, TOTAL).numFmt).toBe("#,##0.00");
  });

  it("keeps the creation date on the day in America/Recife for an order created at 23:00 there", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    // 23:00 on 2026-12-04 in Recife, already 2026-12-05 in UTC.
    await createOrder(seller, customer.id, {
      createdAt: new Date("2026-12-05T02:00:00.000Z"),
    });

    const sheet = await exportedSheet(seller);

    expect(columnOf(sheet, DATE)).toEqual([
      new Date("2026-12-04T00:00:00.000Z"),
    ]);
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

    const sheet = await exportedSheet(seller);

    expect(columnOf(sheet, STATUS)).toEqual(statuses.map(([, label]) => label));
    expect(JSON.stringify(rowsOf(sheet).slice(1))).not.toMatch(
      /DRAFT|SENDING|SENT_TO_ERP|SEND_ERROR|CREDIT_BLOCKED|AWAITING_FINANCE|APPROVED|REJECTED/,
    );
  });

  it("puts a ' before a customer name starting with = and keeps it text", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id, {
      erpId: "C0003",
      name: '=HYPERLINK("http://example.test")',
    });
    await createOrder(seller, customer.id, { totalCents: 100_000 });

    const sheet = await exportedSheet(seller);
    const cell = sheet.getCell(FIRST_DATA_ROW, NAME);

    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe('\'=HYPERLINK("http://example.test")');
    expect(cell.formula).toBeUndefined();
    // The amount stays a number, never guarded.
    expect(sheet.getCell(FIRST_DATA_ROW, TOTAL).value).toBe(1000);
  });

  it("widens the customer name column for a long name", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id, {
      name: "Construtora e Incorporadora Maracatu do Nordeste Ltda",
    });
    await createOrder(seller, customer.id);

    const sheet = await exportedSheet(seller);

    // The default width of a column is about 8.43 characters.
    expect(sheet.getColumn(NAME).width).toBeGreaterThan(40);
  });
});
