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
  csvLines,
  download,
  expectProblem,
  fileNameOf,
} from "../../tests/support/csv-download.js";
import { customerData, userData } from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type {
  CustomerStatus,
  Role,
} from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Change s3-12-csv-export: the customer export follows the customer search.
// Invented data that exists only inside the isolated test database and app.
const EXPORT = "/api/v1/customers/export";
const HEADER = "Código;Nome;CNPJ;Situação;Vendedor";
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

// The name field of each data row, for rows without quoted separators.
function names(lines: string[]): string[] {
  return lines.slice(1).map((line) => line.split(";")[1] ?? "");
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
    "answers a CSV file to %s",
    async (role) => {
      const user = await createUser(role);

      const lines = csvLines(await exportCustomers(user.authorization));

      expect(lines[0]).toBe(HEADER);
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

    const lines = csvLines(await exportCustomers(sellerA.authorization));

    expect(names(lines)).toEqual(["Alfa Own Ltda", "Beta Own Ltda"]);
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "gives %s every customer, an unlinked one included",
    async (role) => {
      const user = await createUser(role);
      const seller = await createUser("SELLER");
      await createCustomer("Alfa Ltda", seller.id);
      await createCustomer("Beta Ltda", null);

      const lines = csvLines(await exportCustomers(user.authorization));

      expect(names(lines)).toEqual(["Alfa Ltda", "Beta Ltda"]);
    },
  );

  it("narrows the file with the search text as the search does", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("Construtora Maracatu Ltda", null);
    await createCustomer("Padaria Frevo Ltda", null, { erpId: "MAR9" });
    await createCustomer("Loja Centro Ltda", null);

    const lines = csvLines(
      await exportCustomers(manager.authorization, { q: "mar" }),
    );

    expect(names(lines)).toEqual([
      "Construtora Maracatu Ltda",
      "Padaria Frevo Ltda",
    ]);
  });

  it("writes the header only when nothing matches", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("Construtora Maracatu Ltda", null);

    const lines = csvLines(
      await exportCustomers(manager.authorization, { q: "zzzz" }),
    );

    expect(lines).toEqual([HEADER]);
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
    const lines = csvLines(file);

    expect(lines).toHaveLength(5001);
    expect(names(lines).at(-1)).toBe("Cliente 5000");
    expect(fileNameOf(file)).toBe("clientes-2026-12-04-incompleto.csv");
  });

  it("keeps the plain name at exactly 5,000 rows", async () => {
    const manager = await createUser("MANAGER");
    await createManyCustomers(5000, null);

    const file = await exportCustomers(manager.authorization);

    expect(csvLines(file)).toHaveLength(5001);
    expect(fileNameOf(file)).toBe("clientes-2026-12-04.csv");
  });

  it("applies the limit after the seller's portfolio", async () => {
    const seller = await createUser("SELLER");
    const other = await createUser("SELLER");
    await createManyCustomers(5001, other.id);
    await createCustomer("Zz Own Ltda", seller.id);

    const file = await exportCustomers(seller.authorization);

    expect(names(csvLines(file))).toEqual(["Zz Own Ltda"]);
    expect(fileNameOf(file)).toBe("clientes-2026-12-04.csv");
  });
});

describe("customer export file", () => {
  it("names the file with the day in America/Recife and is not cached", async () => {
    // 22:30 on 2026-12-09 in Recife, already 2026-12-10 in UTC.
    currentTime = new Date("2026-12-10T01:30:00.000Z");
    const manager = await createUser("MANAGER");

    const file = await exportCustomers(manager.authorization);

    expect(fileNameOf(file)).toBe("clientes-2026-12-09.csv");
    expect(file.headers["cache-control"]).toBe("no-store");
  });

  it("writes code, name, masked CNPJ, status label and seller name", async () => {
    const seller = await createUser("SELLER", "Ana Souza");
    await createCustomer("Construtora Maracatu Ltda", seller.id, {
      erpId: "C0001",
      cnpj: "12345678000190",
    });

    const lines = csvLines(await exportCustomers(seller.authorization));

    expect(lines).toEqual([
      HEADER,
      "C0001;Construtora Maracatu Ltda;12.345.678/0001-90;Ativo;Ana Souza",
    ]);
  });

  it("leaves the seller field empty for a customer without a seller", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("Sem Carteira Ltda", null, {
      erpId: "C0002",
      cnpj: "00000000000191",
    });

    const lines = csvLines(await exportCustomers(manager.authorization));

    expect(lines[1]).toBe("C0002;Sem Carteira Ltda;00.000.000/0001-91;Ativo;");
  });

  it("writes every status as the screen labels it, never the code", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer("A Ativo", null, { status: "ACTIVE" });
    await createCustomer("B Bloqueado", null, { status: "BLOCKED" });
    await createCustomer("C Inativo", null, { status: "INACTIVE" });
    await createCustomer("D Prospecto", null, { status: "PROSPECT" });

    const lines = csvLines(await exportCustomers(manager.authorization));

    expect(lines.slice(1).map((line) => line.split(";")[3])).toEqual([
      "Ativo",
      "Bloqueado",
      "Inativo",
      "Prospecto",
    ]);
    expect(lines.join("\n")).not.toMatch(/ACTIVE|BLOCKED|INACTIVE|PROSPECT/);
  });

  it("quotes a name holding the separator and quotes", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer('Silva; Souza "Filial"', null, {
      erpId: "C0003",
      cnpj: "11222333000144",
    });

    const lines = csvLines(await exportCustomers(manager.authorization));

    expect(lines[1]).toBe(
      'C0003;"Silva; Souza ""Filial""";11.222.333/0001-44;Ativo;',
    );
  });
});

describe("customer export formula injection guard", () => {
  it("puts a ' before a customer name starting with =", async () => {
    const manager = await createUser("MANAGER");
    await createCustomer('=HYPERLINK("http://example.test")', null, {
      erpId: "C0004",
      cnpj: "11222333000144",
    });

    const lines = csvLines(await exportCustomers(manager.authorization));

    expect(lines[1]).toBe(
      'C0004;"\'=HYPERLINK(""http://example.test"")";11.222.333/0001-44;Ativo;',
    );
  });

  it.each(["+", "-", "@", "  ="])(
    "puts a ' before a customer name starting with %j",
    async (start) => {
      const manager = await createUser("MANAGER");
      await createCustomer(`${start}SUM(1,2)`, null);

      const lines = csvLines(await exportCustomers(manager.authorization));

      expect(names(lines)).toEqual([`'${start}SUM(1,2)`]);
    },
  );

  it("guards the seller name and the customer code too", async () => {
    const seller = await createUser("SELLER", "=Vendedor");
    await createCustomer("Loja Ltda", seller.id, {
      erpId: "-C0005",
      cnpj: "11222333000144",
    });

    const lines = csvLines(await exportCustomers(seller.authorization));

    expect(lines[1]).toBe(
      "'-C0005;Loja Ltda;11.222.333/0001-44;Ativo;'=Vendedor",
    );
  });
});
