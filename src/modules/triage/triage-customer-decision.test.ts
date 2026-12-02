import { describe, expect, it, vi } from "vitest";

import {
  decideCustomer,
  type CustomerLookup,
  type CustomerRecord,
} from "./triage-customer-decision.js";

const cnpjA = "12345678000195";
const cnpjAFormatted = "12.345.678/0001-95";
const cnpjB = "61636375000137";
const cnpjC = "85320070000180";
const cnpjWithBadDigits = "12.345.678/0001-96";

function customer(erpId: string, name: string, cnpj: string): CustomerRecord {
  return { id: `id-${erpId}`, erpId, name, cnpj };
}

// A fake directory standing in for the database. The name lookup deliberately
// returns EVERY customer: the decision code must apply the name rule itself.
function directory(customers: CustomerRecord[]): CustomerLookup & {
  findByCnpjs: ReturnType<typeof vi.fn>;
  findNameCandidates: ReturnType<typeof vi.fn>;
} {
  return {
    findByCnpjs: vi.fn((cnpjs: string[]) =>
      Promise.resolve(customers.filter((item) => cnpjs.includes(item.cnpj))),
    ),
    findNameCandidates: vi.fn(() => Promise.resolve(customers)),
  };
}

describe("decideCustomer with exactly one valid CNPJ", () => {
  it("confirms the customer that owns the CNPJ, written with punctuation", async () => {
    const owner = customer("C-001", "Mercado Alfa", cnpjA);
    const lookup = directory([owner, customer("C-002", "Outro", cnpjB)]);

    const result = await decideCustomer(
      { cnpjs: [cnpjAFormatted], customerName: null },
      lookup,
    );

    expect(result).toEqual({ outcome: "confirmed", match: owner, options: [] });
  });

  it("counts a CNPJ repeated in several formats once and still confirms", async () => {
    const owner = customer("C-001", "Mercado Alfa", cnpjA);
    const lookup = directory([owner]);

    const result = await decideCustomer(
      { cnpjs: [cnpjAFormatted, cnpjA, cnpjAFormatted], customerName: null },
      lookup,
    );

    expect(result.outcome).toBe("confirmed");
    expect(lookup.findByCnpjs).toHaveBeenCalledWith([cnpjA]);
  });

  it("ignores an invalid CNPJ next to one valid CNPJ and confirms", async () => {
    const owner = customer("C-001", "Mercado Alfa", cnpjA);

    const result = await decideCustomer(
      { cnpjs: [cnpjWithBadDigits, cnpjAFormatted], customerName: null },
      directory([owner]),
    );

    expect(result).toEqual({ outcome: "confirmed", match: owner, options: [] });
  });

  it("asks a person to choose when two customers share the CNPJ", async () => {
    const first = customer("C-001", "Mercado Alfa", cnpjA);
    const second = customer("C-002", "Mercado Alfa Filial", cnpjA);

    const result = await decideCustomer(
      { cnpjs: [cnpjA], customerName: null },
      directory([second, first]),
    );

    expect(result).toEqual({
      outcome: "needs_choice",
      match: null,
      options: [first, second],
    });
  });

  it("answers not_found when no customer has the CNPJ", async () => {
    const result = await decideCustomer(
      { cnpjs: [cnpjA], customerName: null },
      directory([customer("C-002", "Outro", cnpjB)]),
    );

    expect(result).toEqual({ outcome: "not_found", match: null, options: [] });
  });

  it("does not fall back to the name when the valid CNPJ is unknown", async () => {
    const lookup = directory([customer("C-002", "Mercado Alfa", cnpjB)]);

    const result = await decideCustomer(
      { cnpjs: [cnpjA], customerName: "Mercado Alfa" },
      lookup,
    );

    expect(result).toEqual({ outcome: "not_found", match: null, options: [] });
    expect(lookup.findNameCandidates).not.toHaveBeenCalled();
  });
});

describe("decideCustomer with two or more valid CNPJs (Palmares)", () => {
  it("offers every matching customer and never confirms", async () => {
    const a = customer("C-001", "Palmares Norte", cnpjA);
    const b = customer("C-002", "Palmares Sul", cnpjB);
    const c = customer("C-003", "Palmares Leste", cnpjC);

    const result = await decideCustomer(
      { cnpjs: [cnpjA, cnpjB, cnpjC], customerName: null },
      directory([a, b, c]),
    );

    expect(result).toEqual({
      outcome: "needs_choice",
      match: null,
      options: [c, a, b],
    });
  });

  it("does not confirm even when only one of the CNPJs matches a customer", async () => {
    const onlyMatch = customer("C-001", "Palmares Norte", cnpjA);

    const result = await decideCustomer(
      { cnpjs: [cnpjA, cnpjB], customerName: null },
      directory([onlyMatch]),
    );

    expect(result).toEqual({
      outcome: "needs_choice",
      match: null,
      options: [onlyMatch],
    });
  });

  it("answers not_found when none of the CNPJs matches a customer", async () => {
    const result = await decideCustomer(
      { cnpjs: [cnpjA, cnpjB], customerName: null },
      directory([customer("C-009", "Outro", cnpjC)]),
    );

    expect(result).toEqual({ outcome: "not_found", match: null, options: [] });
  });
});

describe("decideCustomer without a valid CNPJ (Salgueiro)", () => {
  it("never confirms a single name match: a person must choose", async () => {
    const only = customer("C-001", "Salgueiro Atacado", cnpjA);

    const result = await decideCustomer(
      { cnpjs: [], customerName: "Salgueiro" },
      directory([only, customer("C-002", "Mercado Alfa", cnpjB)]),
    );

    expect(result).toEqual({
      outcome: "needs_choice",
      match: null,
      options: [only],
    });
  });

  it("treats a CNPJ with wrong check digits as no CNPJ", async () => {
    const only = customer("C-001", "Salgueiro Atacado", cnpjA);

    const result = await decideCustomer(
      { cnpjs: [cnpjWithBadDigits], customerName: "Salgueiro" },
      directory([only]),
    );

    expect(result).toEqual({
      outcome: "needs_choice",
      match: null,
      options: [only],
    });
  });

  it("offers all the customers whose name contains the text", async () => {
    const one = customer("C-001", "Salgueiro Atacado", cnpjA);
    const two = customer("C-002", "Casa Salgueiro", cnpjB);
    const three = customer("C-003", "Salgueiro & Filhos", cnpjC);

    const result = await decideCustomer(
      { cnpjs: [], customerName: "salgueiro" },
      directory([one, two, three, customer("C-004", "Palmares", "x")]),
    );

    expect(result.outcome).toBe("needs_choice");
    expect(result.options).toEqual([two, three, one]);
  });

  it("matches ignoring case but without folding accents", async () => {
    const upper = customer("C-001", "Comercial SILVA Ltda", cnpjA);
    const accented = customer("C-002", "Comércio Silvá", cnpjB);

    const result = await decideCustomer(
      { cnpjs: [], customerName: "silva" },
      directory([upper, accented]),
    );

    expect(result.options).toEqual([upper]);
  });

  it("answers not_found when no name contains the text", async () => {
    const result = await decideCustomer(
      { cnpjs: [], customerName: "Inexistente" },
      directory([customer("C-001", "Mercado Alfa", cnpjA)]),
    );

    expect(result).toEqual({ outcome: "not_found", match: null, options: [] });
  });

  it.each([null, "", "   "])(
    "answers not_found without searching when the name is %j",
    async (customerName) => {
      const lookup = directory([customer("C-001", "Mercado Alfa", cnpjA)]);

      const result = await decideCustomer({ cnpjs: [], customerName }, lookup);

      expect(result).toEqual({
        outcome: "not_found",
        match: null,
        options: [],
      });
      expect(lookup.findNameCandidates).not.toHaveBeenCalled();
    },
  );
});

describe("decideCustomer options", () => {
  it("returns at most 10 options: the first 10 by name, then ERP code", async () => {
    const customers = Array.from({ length: 14 }, (_, index) =>
      customer(
        `C-${String(index + 1).padStart(3, "0")}`,
        `Loja ${String.fromCharCode(78 - index)}`,
        "x",
      ),
    );

    const result = await decideCustomer(
      { cnpjs: [], customerName: "loja" },
      directory(customers),
    );

    // Names run from "Loja N" down to "Loja A", so the first 10 by name are A..J.
    const expected = [...customers].reverse().slice(0, 10);
    expect(result.options).toHaveLength(10);
    expect(result.options).toEqual(expected);
  });

  it("orders customers with the same name by ERP code", async () => {
    const second = customer("C-002", "Mercado Alfa", cnpjA);
    const first = customer("C-001", "Mercado Alfa", cnpjB);

    const result = await decideCustomer(
      { cnpjs: [], customerName: "mercado" },
      directory([second, first]),
    );

    expect(result.options.map((item) => item.erpId)).toEqual([
      "C-001",
      "C-002",
    ]);
  });
});

describe("decideCustomer and the model's own claims", () => {
  it("ignores a customer the model claims to have confirmed", async () => {
    const claimed = customer("C-001", "Salgueiro Atacado", cnpjA);
    const input = {
      cnpjs: [],
      customerName: "Salgueiro",
      claimedConfirmedCustomerId: claimed.id,
      outcome: "confirmed",
    };

    const result = await decideCustomer(input, directory([claimed]));

    expect(result.outcome).toBe("needs_choice");
    expect(result.match).toBeNull();
  });
});
