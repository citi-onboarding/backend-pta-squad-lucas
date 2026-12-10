import { createHash, randomBytes } from "node:crypto";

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

import { customerData, userData } from "../../tests/support/data-factories.js";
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
import type {
  CustomerStatus,
  Role,
} from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Change s3-12-csv-export: the customer export follows the customer search.
// Second version: an Excel file, read back with the library that writes it.
// Invented data that exists only inside the isolated test database and app.
const EXPORT = "/api/v1/customers/export";
const HEADER = ["Código", "Nome", "CNPJ", "Situação", "Vendedor"];
const NAME = 2;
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
    'TRUNCATE TABLE "users", "customers" CASCADE',
  );
});

async function createUser(role: Role, name?: string) {
  const user = await testDatabase.database.user.create({
    data: userData({ role, ...(name ? { name } : {}) }),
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

function createCustomer(
  name: string,
  sellerId: string | null,
  overrides: { erpId?: string; cnpj?: string; status?: CustomerStatus } = {},
) {
  return testDatabase.database.customer.create({
    data: customerData({ name, sellerId, ...overrides }),
  });
}

// Many customers in one statement, named so that the name order is the index.
function createManyCustomers(count: number, sellerId: string | null) {
  return testDatabase.database.customer.createMany({
    data: Array.from({ length: count }, (_, index) =>
      customerData({
        name: `Cliente ${String(index + 1).padStart(4, "0")}`,
        sellerId,
      }),
    ),
  });
}

function exportCustomers(
  authorization: string | null,
  query: Record<string, string> = {},
) {
  const test = request(app).get(EXPORT).query(query);
  return download(
    authorization ? test.set("Authorization", authorization) : test,
  );
}

async function exportedSheet(
  authorization: string,
  query: Record<string, string> = {},
) {
  return openSheet(await exportCustomers(authorization, query));
}

describe("customer export access", () => {
  it("answers 401 without a session", async () => {
    expectProblem(await exportCustomers(null), 401);
  });

  it("answers 403 to an ADMIN", async () => {
    const admin = await createUser("ADMIN");
    await createCustomer("Maracatu Ltda", null);

    expectProblem(await exportCustomers(admin.authorization), 403);
  });

  it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
    "answers an Excel file to %s",
    async (role) => {
      const user = await createUser(role);

      const sheet = await exportedSheet(user.authorization);

      expect(rowsOf(sheet)[0]).toEqual(HEADER);
    },
  );
});

describe("customer export scope and search (RN-08)", () => {
  it("gives a seller only their own portfolio, sorted by name", async () => {
    const sellerA = await createUser("SELLER", "Ana Souza");
    const sellerB = await createUser("SELLER");
    await createCustomer("Beta Own Ltda", sellerA.id);
    await createCustomer("Alfa Own Ltda", sellerA.id);
    await createCustomer("Alfa Other Ltda", sellerB.id);
    await createCustomer("Alfa Unlinked Ltda", null);

    const sheet = await exportedSheet(sellerA.authorization);

    expect(columnOf(sheet, NAME)).toEqual(["Alfa Own Ltda", "Beta Own Ltda"]);
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "gives %s every customer, an unlinked one included",
    async (role) => {
      const user = await createUser(role);
      const seller = await createUser("SELLER");
      await createCustomer("Alfa Ltda", seller.id);
      await createCustomer("Beta Ltda", null);

      const sheet = await exportedSheet(user.authorization);

      expect(columnOf(sheet, NAME)).toEqual(["Alfa Ltda", "Beta Ltda"]);
    },
  );

  it("narrows the file with the search text as the search does", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("Construtora Maracatu Ltda", null);
    await createCustomer("Padaria Frevo Ltda", null, { erpId: "MAR9" });
    await createCustomer("Loja Centro Ltda", null);

    const sheet = await exportedSheet(manager.authorization, { q: "mar" });

    expect(columnOf(sheet, NAME)).toEqual([
      "Construtora Maracatu Ltda",
      "Padaria Frevo Ltda",
    ]);
  });

  it("writes the header only when nothing matches", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("Construtora Maracatu Ltda", null);

    const sheet = await exportedSheet(manager.authorization, { q: "zzzz" });

    expect(rowsOf(sheet)).toEqual([HEADER]);
  });

  it("rejects a parameter that would pick another portfolio", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    await createCustomer("Maracatu B Ltda", sellerB.id);

    expectProblem(
      await exportCustomers(sellerA.authorization, { sellerId: sellerB.id }),
      400,
    );
  });
});

describe("customer export row limit", () => {
  it("cuts the file at 5,000 rows and names it -incompleto", async () => {
    const manager = await createUser("MANAGER");
    await createManyCustomers(5001, null);

    const file = await exportCustomers(manager.authorization);
    const sheet = await openSheet(file);

    expect(columnOf(sheet, NAME)).toHaveLength(5000);
    expect(columnOf(sheet, NAME).at(-1)).toBe("Cliente 5000");
    expect(fileNameOf(file)).toBe("clientes-2026-12-04-incompleto.xlsx");
  });

  it("keeps the plain name at exactly 5,000 rows", async () => {
    const manager = await createUser("MANAGER");
    await createManyCustomers(5000, null);

    const file = await exportCustomers(manager.authorization);

    expect(columnOf(await openSheet(file), NAME)).toHaveLength(5000);
    expect(fileNameOf(file)).toBe("clientes-2026-12-04.xlsx");
  });

  it("applies the limit after the seller's portfolio", async () => {
    const seller = await createUser("SELLER");
    const other = await createUser("SELLER");
    await createManyCustomers(5001, other.id);
    await createCustomer("Zz Own Ltda", seller.id);

    const file = await exportCustomers(seller.authorization);

    expect(columnOf(await openSheet(file), NAME)).toEqual(["Zz Own Ltda"]);
    expect(fileNameOf(file)).toBe("clientes-2026-12-04.xlsx");
  });
});

describe("customer export file", () => {
  it("names the file with the day in America/Recife and is not cached", async () => {
    // 22:30 on 2026-12-09 in Recife, already 2026-12-10 in UTC.
    currentTime = new Date("2026-12-10T01:30:00.000Z");
    const manager = await createUser("MANAGER");

    const file = await exportCustomers(manager.authorization);

    expect(fileNameOf(file)).toBe("clientes-2026-12-09.xlsx");
    expect(file.headers["cache-control"]).toBe("no-store");
  });

  it("holds one worksheet named Clientes with a bold header", async () => {
    const manager = await createUser("MANAGER");

    const sheet = await exportedSheet(manager.authorization);

    expect(sheet.name).toBe("Clientes");
    for (let column = 1; column <= HEADER.length; column += 1) {
      expect(sheet.getCell(HEADER_ROW, column).font?.bold).toBe(true);
    }
  });

  it("writes code, name, masked CNPJ, status label and seller name as text", async () => {
    const seller = await createUser("SELLER", "Ana Souza");
    await createCustomer("Construtora Maracatu Ltda", seller.id, {
      erpId: "C0001",
      cnpj: "12345678000190",
    });

    const sheet = await exportedSheet(seller.authorization);

    expect(rowsOf(sheet)).toEqual([
      HEADER,
      [
        "C0001",
        "Construtora Maracatu Ltda",
        "12.345.678/0001-90",
        "Ativo",
        "Ana Souza",
      ],
    ]);
    for (let column = 1; column <= HEADER.length; column += 1) {
      expect(sheet.getCell(FIRST_DATA_ROW, column).type).toBe(
        ExcelJS.ValueType.String,
      );
    }
  });

  it("keeps the leading zeros of a CNPJ", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("Sem Carteira Ltda", null, {
      erpId: "C0002",
      cnpj: "00000000000191",
    });

    const sheet = await exportedSheet(manager.authorization);

    expect(sheet.getCell(`C${FIRST_DATA_ROW}`).value).toBe(
      "00.000.000/0001-91",
    );
  });

  it("leaves the seller cell empty for a customer without a seller", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("Sem Carteira Ltda", null);

    const sheet = await exportedSheet(manager.authorization);

    expect(sheet.getCell(`E${FIRST_DATA_ROW}`).type).toBe(
      ExcelJS.ValueType.Null,
    );
  });

  it("widens the name column for a long name", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer(
      "Construtora e Incorporadora Maracatu do Nordeste Ltda",
      null,
    );

    const sheet = await exportedSheet(manager.authorization);

    // The default width of a column is about 8.43 characters.
    expect(sheet.getColumn(NAME).width).toBeGreaterThan(40);
  });

  it("writes every status as the screen labels it, never the code", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("A Ativo", null, { status: "ACTIVE" });
    await createCustomer("B Bloqueado", null, { status: "BLOCKED" });
    await createCustomer("C Inativo", null, { status: "INACTIVE" });
    await createCustomer("D Prospecto", null, { status: "PROSPECT" });

    const sheet = await exportedSheet(manager.authorization);

    expect(columnOf(sheet, 4)).toEqual([
      "Ativo",
      "Bloqueado",
      "Inativo",
      "Prospecto",
    ]);
    expect(JSON.stringify(rowsOf(sheet))).not.toMatch(
      /ACTIVE|BLOCKED|INACTIVE|PROSPECT/,
    );
  });

  it("keeps a name holding a separator and quotes as it is", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer('Silva; Souza "Filial"', null);

    const sheet = await exportedSheet(manager.authorization);

    expect(columnOf(sheet, NAME)).toEqual(['Silva; Souza "Filial"']);
  });
});

describe("customer export formula injection guard", () => {
  it("puts a ' before a customer name starting with = and keeps it text", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer('=HYPERLINK("http://example.test")', null);

    const sheet = await exportedSheet(manager.authorization);
    const cell = sheet.getCell(FIRST_DATA_ROW, NAME);

    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe('\'=HYPERLINK("http://example.test")');
    expect(cell.formula).toBeUndefined();
  });

  it.each(["+", "-", "@", "  ="])(
    "puts a ' before a customer name starting with %j",
    async (start) => {
      const manager = await createUser("MANAGER");
      await createCustomer(`${start}SUM(1,2)`, null);

      const sheet = await exportedSheet(manager.authorization);

      expect(columnOf(sheet, NAME)).toEqual([`'${start}SUM(1,2)`]);
    },
  );

  it("guards the seller name and the customer code too", async () => {
    const seller = await createUser("SELLER", "=Vendedor");
    await createCustomer("Loja Ltda", seller.id, { erpId: "-C0005" });

    const sheet = await exportedSheet(seller.authorization);

    expect(sheet.getCell(`A${FIRST_DATA_ROW}`).value).toBe("'-C0005");
    expect(sheet.getCell(`E${FIRST_DATA_ROW}`).value).toBe("'=Vendedor");
  });
});
