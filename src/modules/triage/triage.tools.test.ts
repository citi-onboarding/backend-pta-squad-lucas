import { describe, expect, it, vi } from "vitest";

import {
  createTriageTools,
  type TriageReadRepository,
} from "./triage.tools.js";

const READ_TOOL_NAMES = [
  "find_customer",
  "list_contracts",
  "list_products",
  "list_receivables",
];

const customerRow = {
  id: "cus-1",
  erpId: "C0001",
  name: "Mercado Alfa",
  cnpj: "12345678000195",
  city: "Recife",
  state: "PE",
  segment: "Supermarket",
  status: "ACTIVE",
  creditLimitCents: 5_000_000,
};

const receivableRow = {
  id: "rec-1",
  erpId: 900_001,
  customerId: "cus-1",
  erpOrderNumber: 40_001,
  installment: "1/2",
  amountCents: 235_878,
  issuedAt: new Date("2026-10-05T00:00:00.000Z"),
  dueDate: new Date("2026-11-04T00:00:00.000Z"),
  paidAt: null,
  status: "OPEN",
};

const productRow = {
  id: "prod-1",
  erpId: "P00001",
  description: "Rice 5 kg",
  category: "Grains",
  unit: "UN",
  listPriceCents: 2_190,
  active: true,
};

const contractRow = {
  id: "con-1",
  number: "CF-2026-001",
  customerId: "cus-1",
  startDate: new Date("2026-01-01T00:00:00.000Z"),
  endDate: new Date("2026-12-31T00:00:00.000Z"),
  noticeDays: 30,
  autoRenew: true,
  paymentTerms: "30 days",
  minVolumeCents: 3_500_000,
  hasAmendment: false,
  file: "contracts/CF-2026-001.pdf",
};

// A stand-in for the database. Every method records how it was called.
function fakeRepository(rows: { count?: number } = {}) {
  const many = <T extends object>(row: T) =>
    vi.fn(() =>
      Promise.resolve(
        Array.from({ length: rows.count ?? 1 }, (_, index) => ({
          ...row,
          id: `${(row as { id: string }).id}-${String(index)}`,
        })),
      ),
    );

  return {
    findCustomers: many(customerRow),
    listReceivables: many(receivableRow),
    listProducts: many(productRow),
    listContracts: many(contractRow),
    listCatalog: vi.fn(() => Promise.resolve([])),
    readCustomerChecks: vi.fn(() => Promise.resolve([])),
  } satisfies TriageReadRepository;
}

// One valid call per tool, used by the tests that treat all tools alike.
type ToolReadMethod =
  "findCustomers" | "listReceivables" | "listProducts" | "listContracts";

const validCalls: [string, unknown, ToolReadMethod][] = [
  ["find_customer", { name: "Alfa" }, "findCustomers"],
  ["list_receivables", { customerId: "cus-1" }, "listReceivables"],
  ["list_products", { search: "rice" }, "listProducts"],
  ["list_contracts", { customerId: "cus-1" }, "listContracts"],
];

describe("triage tools offered to the model", () => {
  it("offers exactly the four read tools and nothing else", () => {
    const { definitions } = createTriageTools(fakeRepository());

    expect(definitions.map((tool) => tool.name).sort()).toEqual(
      READ_TOOL_NAMES,
    );
  });

  it("describes every tool and gives it an object input schema", () => {
    const { definitions } = createTriageTools(fakeRepository());

    for (const tool of definitions) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.inputSchema).toMatchObject({ type: "object" });
    }
  });
});

describe("triage tools limit their results to 20 records", () => {
  it.each(validCalls)(
    "%s asks the repository for at most 20 records",
    async (name, input, method) => {
      const repository = fakeRepository();

      await createTriageTools(repository).run(name, input);

      expect(repository[method]).toHaveBeenCalledTimes(1);
      const limit = (repository[method].mock.calls[0] as unknown[]).at(-1);
      expect(limit).toBe(20);
    },
  );

  it.each(validCalls)(
    "%s cuts a longer answer to the first 20 records, in order",
    async (name, input) => {
      const result = await createTriageTools(fakeRepository({ count: 25 })).run(
        name,
        input,
      );

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.records).toHaveLength(20);
      expect((result.records[0] as { id: string }).id).toMatch(/-0$/);
      expect((result.records[19] as { id: string }).id).toMatch(/-19$/);
    },
  );
});

describe("triage tools return raw stored fields only (RN-19)", () => {
  async function onlyRecord(name: string, input: unknown) {
    const result = await createTriageTools(fakeRepository()).run(name, input);
    if (!result.ok) {
      throw new Error("Expected a successful tool result.");
    }
    return result.records[0] as Record<string, unknown>;
  }

  it("find_customer returns the stored customer fields", async () => {
    const record = await onlyRecord("find_customer", { name: "Alfa" });

    expect(Object.keys(record).sort()).toEqual(
      [
        "city",
        "cnpj",
        "creditLimitCents",
        "erpId",
        "id",
        "name",
        "segment",
        "state",
        "status",
      ].sort(),
    );
  });

  it("list_receivables returns stored fields with dates as ISO text and no computed status", async () => {
    const record = await onlyRecord("list_receivables", {
      customerId: "cus-1",
    });

    expect(Object.keys(record).sort()).toEqual(
      [
        "amountCents",
        "customerId",
        "dueDate",
        "erpId",
        "erpOrderNumber",
        "id",
        "installment",
        "issuedAt",
        "paidAt",
        "status",
      ].sort(),
    );
    expect(record).toMatchObject({
      dueDate: "2026-11-04T00:00:00.000Z",
      issuedAt: "2026-10-05T00:00:00.000Z",
      paidAt: null,
      status: "OPEN",
    });
  });

  it("list_products returns the stored product fields", async () => {
    const record = await onlyRecord("list_products", { search: "rice" });

    expect(Object.keys(record).sort()).toEqual(
      [
        "active",
        "category",
        "description",
        "erpId",
        "id",
        "listPriceCents",
        "unit",
      ].sort(),
    );
  });

  it("list_contracts returns stored fields with dates as ISO text and no computed status", async () => {
    const record = await onlyRecord("list_contracts", {
      customerId: "cus-1",
    });

    expect(Object.keys(record).sort()).toEqual(
      [
        "autoRenew",
        "customerId",
        "endDate",
        "file",
        "hasAmendment",
        "id",
        "minVolumeCents",
        "noticeDays",
        "number",
        "paymentTerms",
        "startDate",
      ].sort(),
    );
    expect(record).toMatchObject({
      startDate: "2026-01-01T00:00:00.000Z",
      endDate: "2026-12-31T00:00:00.000Z",
    });
  });
});

describe("find_customer input", () => {
  it("searches by CNPJ using only its digits", async () => {
    const repository = fakeRepository();

    await createTriageTools(repository).run("find_customer", {
      cnpj: "12.345.678/0001-95",
    });

    expect(repository.findCustomers).toHaveBeenCalledWith(
      { cnpj: "12345678000195" },
      20,
    );
  });

  it("searches by name ignoring spaces around it", async () => {
    const repository = fakeRepository();

    await createTriageTools(repository).run("find_customer", {
      name: "  Mercado Alfa ",
    });

    expect(repository.findCustomers).toHaveBeenCalledWith(
      { name: "Mercado Alfa" },
      20,
    );
  });
});

describe("invalid tool calls give the model an error and touch nothing", () => {
  it.each([
    ["find_customer", {}, "neither CNPJ nor name"],
    ["find_customer", { name: "   " }, "blank name"],
    ["find_customer", { cnpj: 123 }, "CNPJ that is not text"],
    ["list_receivables", {}, "missing customer id"],
    ["list_receivables", { customerId: 7 }, "customer id that is not text"],
    ["list_products", { search: "" }, "empty product search"],
    ["list_contracts", { customerId: "" }, "empty customer id"],
    ["list_contracts", "not an object", "input that is not an object"],
    ["list_contracts", undefined, "missing input"],
  ])("%s with %j (%s) returns an error result", async (name, input, _label) => {
    const repository = fakeRepository();

    const result = await createTriageTools(repository).run(name, input);

    expect(result).toEqual({ ok: false, error: expect.any(String) });
    expect(repository.findCustomers).not.toHaveBeenCalled();
    expect(repository.listReceivables).not.toHaveBeenCalled();
    expect(repository.listProducts).not.toHaveBeenCalled();
    expect(repository.listContracts).not.toHaveBeenCalled();
  });

  it.each(["update_customer", "delete_receivable", "run_sql", ""])(
    "an unknown or write tool name (%j) returns an error result",
    async (name) => {
      const repository = fakeRepository();

      const result = await createTriageTools(repository).run(name, {});

      expect(result).toEqual({ ok: false, error: expect.any(String) });
      expect(repository.findCustomers).not.toHaveBeenCalled();
    },
  );

  it("does not throw on an invalid call, so the triage can continue", async () => {
    await expect(
      createTriageTools(fakeRepository()).run("find_customer", null),
    ).resolves.toMatchObject({ ok: false });
  });
});
