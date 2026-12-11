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
  customerData,
  receivableData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Change s2-02-customer-search, cycle 1: the seller portfolio (RN-08) and the
// role access of the customer search and the customer card. Invented data that
// exists only inside the isolated test database and app.
const CUSTOMERS = "/api/v1/customers";
const NOT_FOUND_PROBLEM = {
  type: "about:blank",
  title: "Not Found",
  status: 404,
  detail: "The requested resource was not found.",
};

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;
// The clock of the app, set by the card tests. Sessions use the real one.
const NOON_IN_RECIFE = "2026-12-04T15:00:00.000Z";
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
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers" CASCADE',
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

function createCustomer(name: string, sellerId: string | null) {
  return testDatabase.database.customer.create({
    data: customerData({ name, sellerId }),
  });
}

function search(authorization: string, query: Record<string, string>) {
  return request(app)
    .get(CUSTOMERS)
    .query(query)
    .set("Authorization", authorization);
}

function readCard(authorization: string, customerId: string) {
  return request(app)
    .get(`${CUSTOMERS}/${customerId}`)
    .set("Authorization", authorization);
}

function customerIds(body: { customers?: { id: string }[] }): string[] {
  return (body.customers ?? []).map((customer) => customer.id);
}

function problemOf(body: Record<string, unknown>) {
  return {
    type: body.type,
    title: body.title,
    status: body.status,
    detail: body.detail,
  };
}

describe("customer search portfolio scope (RN-08)", () => {
  it("returns to a seller only the matching customers of their own portfolio", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    const own = await createCustomer("Construtora Maracatu Ltda", sellerA.id);
    await createCustomer("Construtora Maracatu Norte Ltda", sellerB.id);

    const response = await search(sellerA.authorization, { q: "maracatu" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([own.id]);
  });

  it("hides customers without a seller from a seller", async () => {
    const seller = await createUser("SELLER");
    const own = await createCustomer("Maracatu Own Ltda", seller.id);
    await createCustomer("Maracatu Unlinked Ltda", null);

    const response = await search(seller.authorization, { q: "maracatu" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([own.id]);
  });

  it("applies the 20-result limit after the seller's portfolio", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    for (let index = 1; index <= 21; index += 1) {
      await createCustomer(
        `Maracatu B ${String(index).padStart(2, "0")}`,
        sellerB.id,
      );
    }
    // Sorted last by name, so a limit applied before the scope would drop it.
    const own = await createCustomer("Zz Maracatu A", sellerA.id);

    const response = await search(sellerA.authorization, { q: "maracatu" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([own.id]);
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "returns every portfolio, unlinked customers included, to %s",
    async (role) => {
      const user = await createUser(role);
      const sellerA = await createUser("SELLER");
      const sellerB = await createUser("SELLER");
      const ofA = await createCustomer("Maracatu A Ltda", sellerA.id);
      const ofB = await createCustomer("Maracatu B Ltda", sellerB.id);
      const unlinked = await createCustomer("Maracatu C Ltda", null);

      const response = await search(user.authorization, { q: "maracatu" });

      expect(response.status).toBe(200);
      const ids = customerIds(response.body);
      expect(ids).toHaveLength(3);
      expect(ids).toEqual(
        expect.arrayContaining([ofA.id, ofB.id, unlinked.id]),
      );
    },
  );

  it("lists only the seller's own portfolio for an empty query", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    const second = await createCustomer("Beta Own Ltda", sellerA.id);
    const first = await createCustomer("Alfa Own Ltda", sellerA.id);
    await createCustomer("Alfa Other Ltda", sellerB.id);
    await createCustomer("Alfa Unlinked Ltda", null);

    const response = await search(sellerA.authorization, { q: "" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([first.id, second.id]);
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "lists every portfolio for an empty query to %s",
    async (role) => {
      const user = await createUser(role);
      const seller = await createUser("SELLER");
      const linked = await createCustomer("Alfa Ltda", seller.id);
      const unlinked = await createCustomer("Beta Ltda", null);

      const response = await search(user.authorization, { q: "" });

      expect(response.status).toBe(200);
      expect(customerIds(response.body)).toEqual([linked.id, unlinked.id]);
    },
  );

  it("cuts the list of an empty query at 100", async () => {
    const manager = await createUser("MANAGER");
    await testDatabase.database.customer.createMany({
      data: Array.from({ length: 101 }, (_, index) =>
        customerData({
          erpId: `M${String(index).padStart(3, "0")}`,
          name: `Cliente ${String(index).padStart(3, "0")}`,
        }),
      ),
    });

    const response = await search(manager.authorization, { q: "" });

    expect(response.status).toBe(200);
    const codes = (
      response.body as { customers: { erpId: string }[] }
    ).customers.map((customer) => customer.erpId);
    expect(codes).toHaveLength(100);
    expect(codes.at(-1)).toBe("M099");
  });

  it("rejects a seller's attempt to pick another portfolio through the query", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    await createCustomer("Maracatu B Ltda", sellerB.id);

    const response = await search(sellerA.authorization, {
      q: "maracatu",
      sellerId: sellerB.id,
    });

    expect(response.status).toBe(400);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    expect(response.body).not.toHaveProperty("customers");
  });
});

describe("customer card portfolio scope (RN-08)", () => {
  it("returns the card of a customer in the seller's own portfolio", async () => {
    const seller = await createUser("SELLER");
    const own = await createCustomer("Maracatu Own Ltda", seller.id);

    const response = await readCard(seller.authorization, own.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: own.id });
  });

  it("answers another seller's customer, an unlinked customer and an unknown ID with the same 404", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    const ofB = await createCustomer("Maracatu B Ltda", sellerB.id);
    const unlinked = await createCustomer("Maracatu Unlinked Ltda", null);

    const responses = [
      await readCard(sellerA.authorization, ofB.id),
      await readCard(sellerA.authorization, unlinked.id),
      await readCard(sellerA.authorization, randomUUID()),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(problemOf(response.body)).toEqual(NOT_FOUND_PROBLEM);
      const serialized = JSON.stringify(response.body);
      for (const hidden of [ofB, unlinked]) {
        expect(serialized).not.toContain(hidden.name);
        expect(serialized).not.toContain(hidden.cnpj);
      }
    }
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "returns any card to %s",
    async (role) => {
      const user = await createUser(role);
      const seller = await createUser("SELLER");
      const ofSeller = await createCustomer("Maracatu A Ltda", seller.id);
      const unlinked = await createCustomer("Maracatu Unlinked Ltda", null);

      for (const customer of [ofSeller, unlinked]) {
        const response = await readCard(user.authorization, customer.id);

        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ id: customer.id });
      }
    },
  );

  it("moves card access with the customer's portfolio", async () => {
    const sellerA = await createUser("SELLER");
    const sellerB = await createUser("SELLER");
    const customer = await createCustomer("Maracatu Moving Ltda", sellerA.id);
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { sellerId: sellerB.id },
    });

    const toNewSeller = await readCard(sellerB.authorization, customer.id);
    const toPreviousSeller = await readCard(sellerA.authorization, customer.id);

    expect(toNewSeller.status).toBe(200);
    expect(toNewSeller.body).toMatchObject({ id: customer.id });
    expect(toPreviousSeller.status).toBe(404);
    expect(problemOf(toPreviousSeller.body)).toEqual(NOT_FOUND_PROBLEM);
  });
});

describe("customer routes access", () => {
  it("answers 403 to an ADMIN on the search and on the card", async () => {
    const admin = await createUser("ADMIN");
    const customer = await createCustomer("Maracatu Ltda", null);

    const responses = [
      await search(admin.authorization, { q: "maracatu" }),
      await readCard(admin.authorization, customer.id),
    ];

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(JSON.stringify(response.body)).not.toContain(customer.name);
    }
  });

  it("answers 401 without a session on the search and on the card", async () => {
    const customer = await createCustomer("Maracatu Ltda", null);

    const responses = [
      await request(app).get(CUSTOMERS).query({ q: "maracatu" }),
      await request(app).get(`${CUSTOMERS}/${customer.id}`),
    ];

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(JSON.stringify(response.body)).not.toContain(customer.name);
    }
  });
});

// Cycle 2. Every customer gets an explicit CNPJ: the factory ones are padded with
// zeros and would match digit queries by accident.
describe("customer search criteria", () => {
  function createSearchable(
    overrides: Partial<{
      erpId: string;
      name: string;
      cnpj: string;
      sellerId: string | null;
    }>,
  ) {
    return testDatabase.database.customer.create({
      // The default name has no digits, so it never matches a digit query.
      data: customerData({
        name: "Cliente Padrao",
        cnpj: "99999999999999",
        ...overrides,
      }),
    });
  }

  async function searchAsManager(query: Record<string, string>) {
    const manager = await createUser("MANAGER");
    return search(manager.authorization, query);
  }

  async function expectFound(q: string, expected: { id: string }[]) {
    const response = await searchAsManager({ q });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual(expected.map(({ id }) => id));
  }

  it("matches part of the name in any case", async () => {
    const match = await createSearchable({ name: "Construtora Maracatu Ltda" });
    await createSearchable({ name: "Comercial Surubim Ltda" });

    await expectFound("MARACATU", [match]);
  });

  it("matches the start of the customer code in any case", async () => {
    const exact = await createSearchable({ erpId: "C009", name: "Alfa" });
    const longer = await createSearchable({ erpId: "C0091", name: "Beta" });
    await createSearchable({ erpId: "XC009", name: "Gama" });
    await createSearchable({ erpId: "C010", name: "Delta" });

    await expectFound("C00", [exact, longer]);
    await expectFound("c00", [exact, longer]);
  });

  it("still matches a complete customer code", async () => {
    const match = await createSearchable({ erpId: "C0091", name: "Alfa" });
    await createSearchable({ erpId: "C0092", name: "Beta" });

    await expectFound("C0091", [match]);
    await expectFound("c0091", [match]);
  });

  it("does not match the middle or the end of a customer code", async () => {
    await createSearchable({ erpId: "C0091", name: "Alfa" });

    await expectFound("009", []);
    await expectFound("91", []);
  });

  it("matches a CNPJ typed with punctuation", async () => {
    const match = await createSearchable({ cnpj: "61636375000137" });
    await createSearchable({});

    await expectFound("61.636.375/0001-37", [match]);
  });

  it.each(["C0094", "10.774.614/0001-84", "10774614000184"])(
    "finds a customer by the code or the complete CNPJ: %s",
    async (q) => {
      const match = await createSearchable({
        erpId: "C0094",
        cnpj: "10774614000184",
      });
      await createSearchable({});

      await expectFound(q, [match]);
    },
  );

  it.each(["55", "557", "55.7", "55.79", "55.794.120/0001-00", "55 79"])(
    "matches the start of a CNPJ typed as %j",
    async (q) => {
      const match = await createSearchable({ cnpj: "55794120000100" });
      await createSearchable({ cnpj: "66794120000100" });

      await expectFound(q, [match]);
    },
  );

  it.each(["794", "7941", "00100", "120/0001"])(
    "does not match the middle or the end of a CNPJ typed as %j",
    async (q) => {
      await createSearchable({ cnpj: "55794120000100" });

      await expectFound(q, []);
    },
  );

  it("treats the CNPJ prefix as the same for any punctuation", async () => {
    const match = await createSearchable({ cnpj: "55794120000100" });

    await expectFound("55", [match]);
    await expectFound("55.7", [match]);
    await expectFound("557", [match]);
  });

  it("searches the start of a CNPJ with a single digit", async () => {
    const match = await createSearchable({ cnpj: "55794120000100" });
    await createSearchable({ cnpj: "66794120000100" });

    await expectFound("5", [match]);
    await expectFound("5.", [match]);
    await expectFound(" 5/", [match]);
  });

  it.each([".", "/", "-"])(
    "does not compare the text %j, which has no digit, with CNPJs",
    async (q) => {
      await createSearchable({ name: "Alfa", cnpj: "55794120000100" });

      await expectFound(q, []);
    },
  );

  it.each(["C009", "c009", "Loja 55", "55a"])(
    "does not turn the text %j into digits to compare with CNPJs",
    async (q) => {
      // Without the digit rule, "55" inside the text would match this CNPJ.
      await createSearchable({
        erpId: "Z1",
        name: "Alfa",
        cnpj: "00905500000000",
      });
      await createSearchable({
        erpId: "Z2",
        name: "Beta",
        cnpj: "55009000000000",
      });

      await expectFound(q, []);
    },
  );

  it("matches by name and by code the digits a CNPJ also starts with", async () => {
    const byName = await createSearchable({
      name: "Loja 55",
      erpId: "A1",
      cnpj: "11111111111111",
    });
    const byCode = await createSearchable({
      name: "Beta",
      erpId: "55X",
      cnpj: "22222222222222",
    });
    const byCnpj = await createSearchable({
      name: "Gama",
      erpId: "G1",
      cnpj: "55794120000100",
    });
    await createSearchable({ name: "Delta", erpId: "D1" });

    // Ordered by name: Beta, Gama, Loja 55.
    await expectFound("55", [byCode, byCnpj, byName]);
  });

  it.each(["55,7", "55_7"])(
    "does not compare the text %j with CNPJs",
    async (q) => {
      // Only the CNPJ could match: neither the name nor the code holds the text.
      await createSearchable({
        erpId: "Z1",
        name: "Alfa",
        cnpj: "55794120000100",
      });

      await expectFound(q, []);
    },
  );

  it("returns a customer that matches two criteria once", async () => {
    const match = await createSearchable({
      name: "Loja 55",
      erpId: "55X",
      cnpj: "55794120000100",
    });

    await expectFound("55", [match]);
  });

  it.each([
    ["missing", {}],
    ["empty", { q: "" }],
    ["blank", { q: "   " }],
    ["a single space", { q: " " }],
  ] as [string, Record<string, string>][])(
    "lists the customers by name for a %s query",
    async (_label, query) => {
      const beta = await createSearchable({ name: "Beta" });
      const alfa = await createSearchable({ name: "Alfa" });

      const response = await searchAsManager(query);

      expect(response.status).toBe(200);
      expect(customerIds(response.body)).toEqual([alfa.id, beta.id]);
    },
  );

  it.each(["a", "A"])(
    "searches a one-letter query %j by name and by the start of the code",
    async (q) => {
      const byName = await createSearchable({ name: "Maracatu", erpId: "X1" });
      const byCode = await createSearchable({ name: "Beto", erpId: "A100" });
      await createSearchable({ name: "Eloi", erpId: "X2" });

      // Ordered by name: Beto, Maracatu.
      await expectFound(q, [byCode, byName]);
    },
  );

  it("searches a one-digit query by name, by code and by CNPJ", async () => {
    const byName = await createSearchable({
      name: "Loja 5",
      erpId: "A1",
      cnpj: "11111111111111",
    });
    const byCode = await createSearchable({
      name: "Beta",
      erpId: "5X",
      cnpj: "22222222222222",
    });
    const byCnpj = await createSearchable({
      name: "Gama",
      erpId: "G1",
      cnpj: "55794120000100",
    });
    await createSearchable({ name: "Delta", erpId: "D1" });

    // Ordered by name: Beta, Gama, Loja 5.
    await expectFound("5", [byCode, byCnpj, byName]);
  });

  it("lists the scope for a query that is a single space", async () => {
    const beta = await createSearchable({ name: "Beta" });
    const alfa = await createSearchable({ name: "Alfa" });

    await expectFound(" ", [alfa, beta]);
  });

  it.each([
    ["%", "100% Ferro", "%X1"],
    ["_", "Beta_Cia", "_X1"],
    ["\\", "Delta\\Sul", "\\X1"],
  ])(
    "finds the one-character query %j only by that character",
    async (q, nameWithIt, codeWithIt) => {
      const byName = await createSearchable({ name: nameWithIt, erpId: "N1" });
      const byCode = await createSearchable({
        name: "Omega",
        erpId: codeWithIt,
      });
      await createSearchable({ name: "Alfa", erpId: "D1" });

      // Ordered by name: the name with the character, then Omega.
      await expectFound(q, [byName, byCode]);
    },
  );

  it("rejects a query longer than 100 characters", async () => {
    const response = await searchAsManager({ q: "a".repeat(101) });

    expect(response.status).toBe(400);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
  });

  // PostgreSQL rejects a NUL byte in a text parameter, so it is invalid input.
  // The query goes in the URL so that it arrives encoded exactly as written.
  it.each([
    ["SELLER", "ab%00cd"],
    ["SELLER", "%00%00"],
    ["MANAGER", "ab%00cd"],
    ["MANAGER", "%00%00"],
  ] as const)(
    "rejects a %s query with a NUL byte: q=%s",
    async (role, encodedQuery) => {
      const user = await createUser(role);

      const response = await request(app)
        .get(`${CUSTOMERS}?q=${encodedQuery}`)
        .set("Authorization", user.authorization);

      expect(response.status).toBe(400);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expect(response.body).toMatchObject({
        type: "https://node-boilerplate.dev/problems/validation-error",
        title: "Validation Error",
        status: 400,
        detail: "The request did not satisfy the expected contract.",
        errors: [{ path: "q" }],
      });
    },
  );

  it("returns the complete result fields", async () => {
    const seller = await createUser("SELLER");
    const { name: sellerName } =
      await testDatabase.database.user.findUniqueOrThrow({
        where: { id: seller.id },
      });
    const linked = await createSearchable({
      name: "Maracatu A",
      sellerId: seller.id,
    });
    const unlinked = await createSearchable({ name: "Maracatu B" });

    const response = await searchAsManager({ q: "maracatu" });

    expect(response.status).toBe(200);
    const fields = (customer: typeof linked) => ({
      id: customer.id,
      erpId: customer.erpId,
      name: customer.name,
      cnpj: customer.cnpj,
      city: customer.city,
      state: customer.state,
      segment: customer.segment,
      status: customer.status,
    });
    expect(response.body).toEqual({
      customers: [
        { ...fields(linked), seller: { id: seller.id, name: sellerName } },
        { ...fields(unlinked), seller: null },
      ],
    });
  });

  it("orders by name then customer code and returns at most 20", async () => {
    // Inserted in reverse, so insertion order cannot pass for the wanted order.
    for (let index = 23; index >= 1; index -= 1) {
      await createSearchable({
        name: `Maracatu ${String(index).padStart(2, "0")}`,
        erpId: `N${String(index).padStart(3, "0")}`,
      });
    }
    await createSearchable({ name: "Maracatu 00", erpId: "T002" });
    await createSearchable({ name: "Maracatu 00", erpId: "T001" });

    const response = await searchAsManager({ q: "maracatu" });

    expect(response.status).toBe(200);
    const codes = (
      response.body as { customers: { erpId: string }[] }
    ).customers.map((customer) => customer.erpId);
    expect(codes).toEqual([
      "T001",
      "T002",
      ...Array.from(
        { length: 18 },
        (_, index) => `N${String(index + 1).padStart(3, "0")}`,
      ),
    ]);
  });

  // %, _ and \ are plain text, not pattern characters. A query of one of them
  // alone is tested apart; the ones below carry their neighbours.
  it("does not list every customer for a percent query", async () => {
    await createSearchable({ name: "Alfa" });
    await createSearchable({ name: "100% Ferro" });

    await expectFound("%%", []);
  });

  it("does not let a percent sign widen the code match", async () => {
    await createSearchable({ erpId: "C0091", name: "Alfa" });

    await expectFound("C%", []);
    await expectFound("%0", []);
  });

  it("does not let a percent sign widen the CNPJ match", async () => {
    await createSearchable({ name: "Alfa", cnpj: "55794120000100" });

    await expectFound("5%", []);
    await expectFound("%7", []);
  });

  it("matches an underscore in the start of a code only by that character", async () => {
    const match = await createSearchable({ erpId: "C_10", name: "Alfa" });
    await createSearchable({ erpId: "CX10", name: "Beta" });

    await expectFound("c_1", [match]);
  });

  it("finds a name with an underscore only by that character", async () => {
    const match = await createSearchable({ name: "Beta_Cia" });
    await createSearchable({ name: "BetaXCia" });

    await expectFound("a_c", [match]);
  });

  it("finds a name with a backslash by that character", async () => {
    const match = await createSearchable({ name: "Delta\\Sul" });

    await expectFound("a\\s", [match]);
  });

  // Characterization of behavior that already existed when they were written.
  it("returns the matches of a query with exactly 2 characters", async () => {
    const match = await createSearchable({ name: "Maracatu" });
    await createSearchable({ name: "Surubim" });

    await expectFound("ar", [match]);
  });

  it.each([
    ["customer code", "c00"],
    ["customer code in upper case", "C00"],
    ["CNPJ digits", "6163"],
    ["formatted CNPJ", "61.63"],
  ])(
    "keeps a seller inside their portfolio when searching by the start of the %s",
    async (_label, q) => {
      const seller = await createUser("SELLER");
      const otherSeller = await createUser("SELLER");
      const own = await createSearchable({
        erpId: "C0092",
        name: "Beta",
        cnpj: "61639999000100",
        sellerId: seller.id,
      });
      const ofOther = await createSearchable({
        erpId: "C0091",
        name: "Alfa",
        cnpj: "61636375000137",
        sellerId: otherSeller.id,
      });
      await createSearchable({
        erpId: "C0093",
        name: "Gama",
        cnpj: "61630000000000",
      });

      const response = await search(seller.authorization, { q });

      expect(response.status).toBe(200);
      expect(customerIds(response.body)).toEqual([own.id]);
      const asManager = await searchAsManager({ q });
      expect(asManager.status).toBe(200);
      expect(customerIds(asManager.body)).toHaveLength(3);
      expect(customerIds(asManager.body)).toContain(ofOther.id);
    },
  );

  it("applies the 20-result limit of a code prefix after the seller's portfolio", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    for (let index = 1; index <= 21; index += 1) {
      await createSearchable({
        erpId: `P${String(index).padStart(3, "0")}`,
        name: `Alfa ${String(index).padStart(2, "0")}`,
        sellerId: otherSeller.id,
      });
    }
    // Sorted last by name, so a limit applied before the scope would drop it.
    const own = await createSearchable({
      erpId: "P099",
      name: "Zz Own",
      sellerId: seller.id,
    });

    const response = await search(seller.authorization, { q: "p0" });

    expect(response.status).toBe(200);
    expect(customerIds(response.body)).toEqual([own.id]);
  });

  it("returns at most 20 customers for a code prefix and for a CNPJ prefix", async () => {
    for (let index = 1; index <= 21; index += 1) {
      const number = String(index).padStart(3, "0");
      await createSearchable({
        erpId: `P${number}`,
        name: `Alfa ${number}`,
        cnpj: `88${number}000000000`,
      });
    }

    for (const q of ["p0", "88"]) {
      const response = await searchAsManager({ q });

      expect(response.status).toBe(200);
      const codes = (
        response.body as { customers: { erpId: string }[] }
      ).customers.map((customer) => customer.erpId);
      expect(codes).toEqual(
        Array.from(
          { length: 20 },
          (_, index) => `P${String(index + 1).padStart(3, "0")}`,
        ),
      );
    }
  });

  it("accepts a query of exactly 100 characters", async () => {
    const match = await createSearchable({ name: "a".repeat(100) });

    await expectFound("a".repeat(100), [match]);
  });

  it("applies the 100-character limit after trimming the ends", async () => {
    const match = await createSearchable({ name: "a".repeat(100) });

    await expectFound(`  ${"a".repeat(100)}  `, [match]);
    const tooLong = await searchAsManager({ q: `  ${"a".repeat(101)}  ` });
    expect(tooLong.status).toBe(400);
  });

  it.each(["BLOCKED", "INACTIVE", "PROSPECT"] as const)(
    "includes a %s customer in the results",
    async (status) => {
      const match = await testDatabase.database.customer.create({
        data: customerData({ name: "Maracatu", status }),
      });

      await expectFound("maracatu", [match]);
    },
  );

  it("ignores spaces at the ends of the query", async () => {
    const match = await createSearchable({ name: "Maracatu" });

    await expectFound("  maracatu  ", [match]);
  });

  it("matches an underscore in a customer code only by that character", async () => {
    const match = await createSearchable({ erpId: "C_1", name: "Alfa" });
    await createSearchable({ erpId: "CX1", name: "Beta" });

    await expectFound("c_1", [match]);
  });

  it("matches a backslash in a customer code only by that character", async () => {
    const match = await createSearchable({ erpId: "D\\1", name: "Alfa" });
    // What an unescaped pattern would match instead.
    await createSearchable({ erpId: "D1", name: "Beta" });

    await expectFound("d\\1", [match]);
  });

  it("answers each search mode in under 2 seconds with 5,000 customers", async () => {
    const customers = Array.from({ length: 5_000 }, (_, index) =>
      customerData({
        erpId: `L${String(index).padStart(5, "0")}`,
        name: `Cliente ${String(index).padStart(5, "0")}`,
        cnpj: `77${String(index).padStart(12, "0")}`,
      }),
    );
    await testDatabase.database.customer.createMany({ data: customers });
    await testDatabase.database.receivable.createMany({
      data: (
        await testDatabase.database.customer.findMany({ select: { id: true } })
      ).map(({ id }) => receivableData({ customerId: id })),
    });
    const manager = await createUser("MANAGER");
    const { id: expectedId } =
      await testDatabase.database.customer.findUniqueOrThrow({
        where: { erpId: "L04999" },
      });

    // Name, customer code and the start of a CNPJ.
    for (const q of ["Cliente 04999", "L04999", "77000000004999"]) {
      // Only the HTTP search is timed; seeding is already done.
      const startedAt = performance.now();
      const response = await search(manager.authorization, { q });
      const elapsedMs = performance.now() - startedAt;

      expect(response.status).toBe(200);
      expect(customerIds(response.body)).toEqual([expectedId]);
      expect(elapsedMs).toBeLessThan(2_000);
    }

    const listStartedAt = performance.now();
    const list = await search(manager.authorization, { q: "" });

    expect(performance.now() - listStartedAt).toBeLessThan(2_000);
    expect(customerIds(list.body)).toHaveLength(100);
  });
});

// Cycle 3. The card is read with a fixed clock: noon of 2026-12-04 in Recife.
describe("customer card content", () => {
  beforeEach(() => {
    currentTime = new Date(NOON_IN_RECIFE);
  });

  function createCardCustomer(
    overrides: Partial<{
      sellerId: string | null;
      erpSellerName: string | null;
      status: "ACTIVE" | "BLOCKED" | "INACTIVE" | "PROSPECT";
      creditLimitCents: number;
    }> = {},
  ) {
    return testDatabase.database.customer.create({
      data: customerData({ creditLimitCents: 1_000_000, ...overrides }),
    });
  }

  function createReceivable(
    customerId: string,
    erpId: number,
    amountCents: number,
    dueDay: string,
    status: "PAID" | "OPEN" | "OVERDUE" = "OPEN",
  ) {
    return testDatabase.database.receivable.create({
      data: receivableData({
        customerId,
        erpId,
        amountCents,
        dueDate: new Date(`${dueDay}T00:00:00.000Z`),
        status,
        paidAt: status === "PAID" ? new Date("2026-11-20") : null,
      }),
    });
  }

  async function cardAs(role: Role, customerId: string) {
    const user = await createUser(role);
    // A seller reaches only their own portfolio.
    if (role === "SELLER") {
      await testDatabase.database.customer.update({
        where: { id: customerId },
        data: { sellerId: user.id },
      });
    }
    const response = await readCard(user.authorization, customerId);
    expect(response.status).toBe(200);
    return response.body as Record<string, unknown>;
  }

  function identityOf(
    customer: Awaited<ReturnType<typeof createCardCustomer>>,
  ) {
    return {
      id: customer.id,
      erpId: customer.erpId,
      name: customer.name,
      cnpj: customer.cnpj,
      city: customer.city,
      state: customer.state,
      segment: customer.segment,
      status: customer.status,
    };
  }

  const emptyCard = {
    credit: {
      limitCents: 1_000_000,
      openCents: 0,
      overdueCents: 0,
      availableCents: 1_000_000,
    },
    overdueReceivables: [],
    newOrder: { allowed: true, reason: null },
    risk: null,
    erpRefreshedAt: null,
  };

  it("carries the identity and the portfolio seller of a linked customer", async () => {
    const seller = await createUser("SELLER");
    const { name: sellerName } =
      await testDatabase.database.user.findUniqueOrThrow({
        where: { id: seller.id },
      });
    const customer = await createCardCustomer({
      sellerId: seller.id,
      erpSellerName: "Patrícia Lins",
    });

    const body = await cardAs("MANAGER", customer.id);

    // The whole body, so no extra field can leak.
    expect(body).toEqual({
      ...identityOf(customer),
      seller: { id: seller.id, name: sellerName },
      erpSellerName: "Patrícia Lins",
      ...emptyCard,
    });
  });

  it("keeps the ERP seller name of a customer without a seller account", async () => {
    const customer = await createCardCustomer({
      erpSellerName: "Vendedor Sem Conta ",
    });

    const body = await cardAs("MANAGER", customer.id);

    expect(body).toEqual({
      ...identityOf(customer),
      seller: null,
      erpSellerName: "Vendedor Sem Conta ",
      ...emptyCard,
    });
  });

  it("shows open and overdue amounts apart and ignores paid receivables", async () => {
    const customer = await createCardCustomer();
    await createReceivable(customer.id, 1, 300_000, "2026-12-20");
    await createReceivable(customer.id, 2, 200_000, "2026-11-30", "OVERDUE");
    await createReceivable(customer.id, 3, 500_000, "2026-11-10", "PAID");

    const body = await cardAs("MANAGER", customer.id);

    expect(body.credit).toEqual({
      limitCents: 1_000_000,
      openCents: 300_000,
      overdueCents: 200_000,
      availableCents: 500_000,
    });
  });

  it("splits by due date, not by the stored status, without changing the available credit", async () => {
    const customer = await createCardCustomer();
    // Stored as OPEN but already past due, and stored as OVERDUE but not yet due.
    await createReceivable(customer.id, 1, 100_000, "2026-12-01", "OPEN");
    await createReceivable(customer.id, 2, 250_000, "2026-12-10", "OVERDUE");

    const body = await cardAs("MANAGER", customer.id);

    expect(body.credit).toEqual({
      limitCents: 1_000_000,
      openCents: 250_000,
      overdueCents: 100_000,
      // limit - (open + overdue), however the split falls.
      availableCents: 650_000,
    });
    expect(body.overdueReceivables).toMatchObject([{ erpId: 1 }]);
  });

  it("counts a receivable due today as open", async () => {
    const customer = await createCardCustomer();
    await createReceivable(customer.id, 1, 100_000, "2026-12-04");

    const body = await cardAs("MANAGER", customer.id);

    expect(body.credit).toMatchObject({
      openCents: 100_000,
      overdueCents: 0,
    });
    expect(body.overdueReceivables).toEqual([]);
  });

  it("counts days in Recife, not in UTC or in the server time zone", async () => {
    const customer = await createCardCustomer();
    await createReceivable(customer.id, 1, 100_000, "2026-12-04");

    // 22:30 on 2026-12-04 in Recife, already 2026-12-05 in UTC.
    currentTime = new Date("2026-12-05T01:30:00.000Z");
    const stillDueToday = await cardAs("MANAGER", customer.id);
    // 00:00 on 2026-12-05 in Recife.
    currentTime = new Date("2026-12-05T03:00:00.000Z");
    const nextDay = await cardAs("MANAGER", customer.id);

    expect(stillDueToday.credit).toMatchObject({
      openCents: 100_000,
      overdueCents: 0,
    });
    expect(nextDay.credit).toMatchObject({
      openCents: 0,
      overdueCents: 100_000,
    });
    expect(nextDay.overdueReceivables).toMatchObject([{ daysOverdue: 1 }]);
  });

  it("does not limit the available credit to zero", async () => {
    const customer = await createCardCustomer({ creditLimitCents: 100_000 });
    await createReceivable(customer.id, 1, 130_000, "2026-12-20");

    const body = await cardAs("MANAGER", customer.id);

    expect(body.credit).toMatchObject({ availableCents: -30_000 });
  });

  it("shows zero amounts and an empty list without receivables", async () => {
    const customer = await createCardCustomer();

    const body = await cardAs("MANAGER", customer.id);

    expect(body.credit).toEqual(emptyCard.credit);
    expect(body.overdueReceivables).toEqual([]);
  });

  it("lists overdue receivables by days overdue, then by receivable number", async () => {
    const customer = await createCardCustomer();
    await createReceivable(customer.id, 104, 40_000, "2026-11-30");
    await createReceivable(customer.id, 101, 10_000, "2026-11-30");
    await createReceivable(customer.id, 103, 30_000, "2026-12-20");
    await createReceivable(customer.id, 102, 20_000, "2026-11-04");

    const body = await cardAs("MANAGER", customer.id);

    const item = (
      erpId: number,
      amountCents: number,
      dueDate: string,
      daysOverdue: number,
    ) => ({ erpId, installment: "1/1", amountCents, dueDate, daysOverdue });
    expect(body.overdueReceivables).toEqual([
      item(102, 20_000, "2026-11-04", 30),
      item(101, 10_000, "2026-11-30", 4),
      item(104, 40_000, "2026-11-30", 4),
    ]);
  });

  it.each(["SELLER", "MANAGER"] as const)(
    "lets a %s start an order for an active customer, even without credit",
    async (role) => {
      const customer = await createCardCustomer({ creditLimitCents: 100_000 });
      await createReceivable(customer.id, 1, 130_000, "2026-11-30");

      const body = await cardAs(role, customer.id);

      expect(body.newOrder).toEqual({ allowed: true, reason: null });
    },
  );

  it.each(["BLOCKED", "INACTIVE", "PROSPECT"] as const)(
    "refuses a new order for a %s customer",
    async (status) => {
      const customer = await createCardCustomer({ status });

      for (const role of ["SELLER", "MANAGER"] as const) {
        const body = await cardAs(role, customer.id);

        expect(body.status).toBe(status);
        expect(body.newOrder).toEqual({
          allowed: false,
          reason: "customer-not-active",
        });
      }
    },
  );

  it.each(["ACTIVE", "BLOCKED"] as const)(
    "never lets FINANCE start an order, customer %s",
    async (status) => {
      const customer = await createCardCustomer({ status });

      const body = await cardAs("FINANCE", customer.id);

      expect(body.newOrder).toEqual({
        allowed: false,
        reason: "role-cannot-order",
      });
    },
  );

  it("reserves an empty risk field", async () => {
    const customer = await createCardCustomer();

    const body = await cardAs("MANAGER", customer.id);

    expect(body).toHaveProperty("risk", null);
  });

  it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
    "rejects an ID that is not a UUID from a %s",
    async (role) => {
      const user = await createUser(role);

      const response = await readCard(user.authorization, "C0091");

      expect(response.status).toBe(400);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
    },
  );
});
