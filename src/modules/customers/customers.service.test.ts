import { describe, expect, it } from "vitest";

import { HttpProblem } from "../../shared/http/problem.js";
import { CustomersService } from "./customers.service.js";
import type {
  CustomerReader,
  CustomerScope,
  CustomersRepository,
} from "./customers.service.js";

const READER_ID = "8a3f2c1e-5b7d-4e9a-a1c2-3d4e5f6a7b8c";
const CUSTOMER_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

// Records the scope of each call; it never holds customers.
function createRecordingRepository() {
  const scopes: CustomerScope[] = [];
  const searches: { criteria: unknown; limit: number }[] = [];
  const repository: CustomersRepository = {
    searchCustomers: (scope, criteria, limit) => {
      scopes.push(scope);
      searches.push({ criteria, limit });
      return Promise.resolve([]);
    },
    findCustomer: (scope) => {
      scopes.push(scope);
      return Promise.resolve(null);
    },
  };
  return { repository, scopes, searches };
}

function reader(role: CustomerReader["role"]): CustomerReader {
  return { id: READER_ID, role };
}

function startService() {
  const recording = createRecordingRepository();
  const service = new CustomersService(
    recording.repository,
    () => new Date("2026-12-05T12:00:00.000Z"),
  );
  return {
    service,
    scopes: recording.scopes,
    searches: recording.searches,
  };
}

async function expectForbidden(pending: Promise<unknown>) {
  const error: unknown = await pending.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpProblem);
  expect((error as HttpProblem).status).toBe(403);
}

describe("customer rules by role", () => {
  it("refuses a search by a role outside the three reading roles before reading customers", async () => {
    const { service, scopes } = startService();

    await expectForbidden(service.search(reader("ADMIN"), "Suape"));

    expect(scopes).toEqual([]);
  });

  it("refuses a card read by a role outside the three reading roles before reading customers", async () => {
    const { service, scopes } = startService();

    await expectForbidden(service.readCard(reader("ADMIN"), CUSTOMER_ID));

    expect(scopes).toEqual([]);
  });

  it.each([
    ["SELLER", { sellerId: READER_ID }],
    ["MANAGER", "all"],
    ["FINANCE", "all"],
  ] as const)(
    "reads customers in the scope of a %s",
    async (role, expected) => {
      const { service, scopes } = startService();

      await service.search(reader(role), "Suape");
      await service.readCard(reader(role), CUSTOMER_ID).catch(() => null);

      expect(scopes).toEqual([expected, expected]);
    },
  );
});

it("includes the calculated risk when reading a customer card", async () => {
  const calculatedAt = new Date("2026-11-23T06:00:00.000Z");
  const storedCustomer = {
    id: CUSTOMER_ID,
    erpId: "C0001",
    name: "Test customer",
    cnpj: "00000000000001",
    city: "Recife",
    state: "PE",
    segment: "Retail",
    status: "ACTIVE" as const,
    seller: null,
    erpSellerName: null,
    creditLimitCents: 0,
    receivables: [],
    risk: { band: "HIGH" as const, mainReason: "Comprou menos.", calculatedAt },
    erpRefreshedAt: null,
  };
  const repository: CustomersRepository = {
    searchCustomers: () => Promise.resolve([]),
    findCustomer: () => Promise.resolve(storedCustomer),
  };
  const service = new CustomersService(repository, () => calculatedAt);

  const card = await service.readCard(reader("MANAGER"), CUSTOMER_ID);
  expect(card.risk).toEqual({
    band: "HIGH",
    mainReason: "Comprou menos.",
    calculatedAt: calculatedAt.toISOString(),
  });
});

// Change s3-09-customer-refresh.
it("shows when the customer's ERP data was last read", async () => {
  const erpRefreshedAt = new Date("2026-12-10T15:00:00.000Z");
  const repository: CustomersRepository = {
    searchCustomers: () => Promise.resolve([]),
    findCustomer: () =>
      Promise.resolve({
        id: CUSTOMER_ID,
        erpId: "C0001",
        name: "Test customer",
        cnpj: "00000000000001",
        city: "Recife",
        state: "PE",
        segment: "Retail",
        status: "ACTIVE" as const,
        seller: null,
        erpSellerName: null,
        creditLimitCents: 0,
        receivables: [],
        risk: null,
        erpRefreshedAt,
      }),
  };
  const service = new CustomersService(repository, () => erpRefreshedAt);

  const card = await service.readCard(reader("MANAGER"), CUSTOMER_ID);

  expect(card.erpRefreshedAt).toBe("2026-12-10T15:00:00.000Z");
});

describe("customer search text", () => {
  it.each([
    ["SELLER", { sellerId: READER_ID }],
    ["MANAGER", "all"],
    ["FINANCE", "all"],
  ] as const)(
    "lists the scope of a %s, up to 100, for an empty text",
    async (role, expected) => {
      const { service, scopes, searches } = startService();

      await service.search(reader(role), "");

      expect(scopes).toEqual([expected]);
      expect(searches).toEqual([{ criteria: null, limit: 100 }]);
    },
  );

  it("refuses the list to a role outside the three reading roles", async () => {
    const { service, scopes } = startService();

    await expectForbidden(service.search(reader("ADMIN"), ""));

    expect(scopes).toEqual([]);
  });

  it.each(["a", "5", "%", "_", "\\", "."])(
    "searches a text of one character: %j",
    async (text) => {
      const { service, scopes, searches } = startService();

      await service.search(reader("MANAGER"), text);

      expect(scopes).toEqual(["all"]);
      expect(searches).toHaveLength(1);
      expect(searches[0]?.limit).toBe(20);
    },
  );

  it("keeps the limit of 20 for a search", async () => {
    const { service, searches } = startService();

    await service.search(reader("MANAGER"), "ar");

    expect(searches).toEqual([
      { criteria: { text: "ar", cnpjPrefix: null }, limit: 20 },
    ]);
  });
});

describe("customer search CNPJ prefix", () => {
  it.each([
    ["5", "5"],
    ["5.", "5"],
    ["55", "55"],
    ["557", "557"],
    ["55.7", "557"],
    ["55.794.120/0001-00", "55794120000100"],
    ["55 7", "557"],
    ["55-7", "557"],
  ])("reads %j as the CNPJ prefix %j", async (text, cnpjPrefix) => {
    const { service, searches } = startService();

    await service.search(reader("MANAGER"), text);

    expect(searches).toEqual([{ criteria: { text, cnpjPrefix }, limit: 20 }]);
  });

  it.each([
    ["a", "a letter"],
    ["%", "a pattern character"],
    ["_", "a pattern character"],
    ["\\", "a pattern character"],
    [".", "punctuation without digits"],
    ["C009", "a customer code"],
    ["c00", "a customer code in lower case"],
    ["Loja 24h", "a name with digits"],
    ["24h", "digits with a letter"],
    ["..", "punctuation without digits"],
    ["55_7", "an underscore is not CNPJ punctuation"],
    ["55%7", "a percent sign is not CNPJ punctuation"],
    ["55,7", "a comma is not CNPJ punctuation"],
  ])("does not compare %j with CNPJs: %s", async (text) => {
    const { service, searches } = startService();

    await service.search(reader("MANAGER"), text);

    expect(searches).toEqual([
      { criteria: { text, cnpjPrefix: null }, limit: 20 },
    ]);
  });
});
