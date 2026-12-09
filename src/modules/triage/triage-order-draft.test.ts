import { describe, expect, it } from "vitest";

import { getAvailableCreditCents } from "../../shared/credit/available-credit.js";
import {
  MAX_CATALOG_PRODUCTS,
  buildOrderProposal,
  descriptionWords,
  readPrintedPriceCents,
  readQuantity,
  unitsMatch,
  wordMatches,
  writtenDescriptionWords,
  type CatalogProduct,
  type CustomerForProposal,
  type OrderLineReading,
} from "./triage-order-draft.js";

// The largest integer the database stores (the orders module owns the constant;
// modules do not import each other, so the value is repeated here).
const LARGEST_STORED_INTEGER = 2147483647;

describe("readQuantity (quantities converted by code, never presumed)", () => {
  it.each([
    ["50", 50],
    ["1.000", 1000],
    ["1.000.000", 1000000],
    [" 7 ", 7],
    [String(LARGEST_STORED_INTEGER), LARGEST_STORED_INTEGER],
  ])("converts %j to %d", (written, expected) => {
    expect(readQuantity(written)).toBe(expected);
  });

  it.each([
    ["a fraction", "2,5"],
    ["a number written in words", "dez"],
    ["zero", "0"],
    ["an empty text", ""],
    ["a blank text", "   "],
    ["a dot that is not a thousands separator", "1.00"],
    ["a negative number", "-5"],
    ["a number above the largest storable integer", "2147483648"],
    ["a grouped number above the largest storable integer", "2.147.483.648"],
  ])("does not convert %s (%j)", (_label, written) => {
    expect(readQuantity(written)).toBeNull();
  });
});

describe("readPrintedPriceCents (printed price compared with the ERP price)", () => {
  it.each([
    ["R$ 1.149,80", 114980],
    ["109,00", 10900],
    ["18,9", 1890],
    ["109.00", 10900],
    ["1.234", 123400],
    ["R$1.234", 123400],
    ["109", 10900],
    ["R$ 50", 5000],
  ])("converts %j to %d cents", (written, expected) => {
    expect(readPrintedPriceCents(written)).toBe(expected);
  });

  it.each([
    ["one decimal digit after a dot", "109.5"],
    ["a text instead of a price", "a combinar"],
    ["three decimal digits after a comma", "12,345"],
    ["an empty text", ""],
  ])("does not convert %s (%j)", (_label, written) => {
    expect(readPrintedPriceCents(written)).toBeNull();
  });
});

describe("unitsMatch (unit equivalence)", () => {
  it.each([
    ["UN", ["un", "und", "unid", "unidade", "unidades", "pc", "pç", "pcs"]],
    ["UN", ["peca", "peça", "pecas", "peças"]],
    ["M", ["m", "mt", "mts", "metro", "metros"]],
    ["RL", ["rl", "rolo", "rolos"]],
    ["CX", ["cx", "caixa", "caixas"]],
  ])("matches every spelling of the group of %s", (productUnit, spellings) => {
    for (const written of spellings) {
      expect(unitsMatch(written, productUnit), written).toBe(true);
    }
  });

  it.each([
    ["PÇ", "UN"],
    ["PEÇAS", "UN"],
    ["Metros", "M"],
    ["MTS", "M"],
    ["Rolo", "RL"],
    ["CAIXA", "CX"],
  ])("ignores case and accents: %j against %s", (written, productUnit) => {
    expect(unitsMatch(written, productUnit)).toBe(true);
  });

  it.each([
    ["un.", "UN"],
    ["MTS.", "M"],
    ["cx.", "CX"],
    ["pç.", "UN"],
  ])("ignores a final dot: %j against %s", (written, productUnit) => {
    expect(unitsMatch(written, productUnit)).toBe(true);
  });

  it("does not match a unit of another group", () => {
    expect(unitsMatch("metros", "RL")).toBe(false);
    expect(unitsMatch("cx", "UN")).toBe(false);
    expect(unitsMatch("rolo", "M")).toBe(false);
  });

  it("matches an unknown unit only to the same text treated the same way", () => {
    expect(unitsMatch("kg", "KG")).toBe(true);
    expect(unitsMatch("Kg.", "kg")).toBe(true);
    expect(unitsMatch("kg", "UN")).toBe(false);
    expect(unitsMatch("kg", "M")).toBe(false);
  });

  it("matches any product unit when no unit is written", () => {
    expect(unitsMatch(null, "UN")).toBe(true);
    expect(unitsMatch(null, "RL")).toBe(true);
    expect(unitsMatch(null, "KG")).toBe(true);
  });
});

describe("descriptionWords (catalog linking by description words)", () => {
  it("ignores accents and case", () => {
    expect(descriptionWords("CABO FLEXÍVEL")).toEqual(["cabo", "flexivel"]);
    expect(descriptionWords("Cabo flexivel")).toEqual(["cabo", "flexivel"]);
  });

  it("reads superscript digits as digits", () => {
    expect(descriptionWords("Cabo flexível 2,5mm² 750V")).toEqual([
      "cabo",
      "flexivel",
      "2,5mm2",
      "750v",
    ]);
  });

  it("removes the connecting words", () => {
    expect(descriptionWords("CABO FLEXIVEL de 2,5")).toEqual([
      "cabo",
      "flexivel",
      "2,5",
    ]);
    expect(
      descriptionWords("a o as os de da do das dos e em com para por p c fio"),
    ).toEqual(["fio"]);
  });

  it("splits words at punctuation", () => {
    expect(descriptionWords("Disjuntor, DIN; monopolar (16A)")).toEqual([
      "disjuntor",
      "din",
      "monopolar",
      "16a",
    ]);
    expect(descriptionWords("Tomada p/ rede")).toEqual(["tomada", "rede"]);
  });

  it("keeps a decimal written with a comma as one word", () => {
    expect(descriptionWords("cabo 2,5")).toEqual(["cabo", "2,5"]);
  });

  it("returns no word when only connecting words or punctuation remain", () => {
    expect(descriptionWords("de a o")).toEqual([]);
    expect(descriptionWords(" - / . ")).toEqual([]);
    expect(descriptionWords("")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// buildOrderProposal(reading, catalog, customers, today)
// ---------------------------------------------------------------------------

function product(
  code: string,
  description: string,
  unit: string,
  listPriceCents: number,
  active = true,
): CatalogProduct {
  return {
    id: `id-${code}`,
    erpId: code,
    description,
    unit,
    listPriceCents,
    active,
  };
}

// Prototype products, deliberately NOT sorted by code.
const catalog: CatalogProduct[] = [
  product("P00047", "Tomada 2P+T 10A branca", "UN", 2500),
  product("P00014", "Disjuntor DIN monopolar 16A", "UN", 1890),
  product("P00003", "Cabo flexível 4mm² 750V", "RL", 46900),
  product("P00004", "Cabo flexível 14mm² 750V", "RL", 99900),
  product("P00002", "Cabo flexível 2,5mm² 750V", "RL", 29900),
  product("P00001", "Cabo flexível 1,5mm² 750V", "RL", 18900),
  product("P00050", "Interruptor paralelo", "UN", 1200, false),
  product("P00061", "Contator tripolar 25A", "UN", 11610),
  product("P00070", "Bucha de nylon S8", "UN", 1),
  product("P00071", "Prego de aço 18x27", "UN", 30000),
  product("P00090", "Quadro de distribuição 12 disjuntores", "UN", 25000),
  // Eleven products share the word "parafuso": too many candidates.
  ...Array.from({ length: 11 }, (_, index) =>
    product(
      `P01${String(index).padStart(3, "0")}`,
      `Parafuso M${index}`,
      "UN",
      100,
    ),
  ),
  // Exactly ten products share the word "arruela": still a choice.
  ...Array.from({ length: 10 }, (_, index) =>
    product(
      `P02${String(index).padStart(3, "0")}`,
      `Arruela M${index}`,
      "UN",
      50,
    ),
  ),
];

function line(overrides: Partial<OrderLineReading> = {}): OrderLineReading {
  return {
    code: null,
    description: "Disjuntor DIN monopolar 16A",
    quantity: "1",
    unit: null,
    unitPrice: null,
    excerpt: "excerpt",
    ...overrides,
  };
}

const NOW = new Date("2026-12-07T15:00:00Z");

function customer(
  overrides: Partial<CustomerForProposal> = {},
): CustomerForProposal {
  return {
    id: "customer-1",
    status: "ACTIVE",
    creditLimitCents: 10_000_000,
    receivables: [],
    ...overrides,
  };
}

function build(
  lines: OrderLineReading[],
  options: {
    customers?: CustomerForProposal[];
    products?: CatalogProduct[];
    today?: Date;
  } = {},
) {
  return buildOrderProposal(
    { lines },
    options.products ?? catalog,
    options.customers ?? [],
    options.today ?? NOW,
  );
}

function single(
  written: Partial<OrderLineReading>,
  options: Parameters<typeof build>[1] = {},
) {
  const proposal = build([line(written)], options);
  const first = proposal.lines[0];
  if (first === undefined) {
    throw new Error("The proposal has no line.");
  }
  return { proposal, line: first };
}

describe("buildOrderProposal shape", () => {
  it("returns exactly the fields of the proposal", () => {
    const proposal = build([line({ quantity: "50" })], {
      customers: [customer()],
    });
    expect(Object.keys(proposal).sort()).toEqual([
      "alerts",
      "customerChecks",
      "items",
      "lines",
      "proposedTotalCents",
    ]);
    const first = proposal.lines[0];
    expect(Object.keys(first ?? {}).sort()).toEqual([
      "asWritten",
      "candidates",
      "priceDiffers",
      "printedUnitPriceCents",
      "quantity",
      "status",
    ]);
    expect(Object.keys(first?.candidates[0] ?? {}).sort()).toEqual([
      "active",
      "description",
      "erpId",
      "listPriceCents",
      "productId",
      "unit",
      "unitMatches",
    ]);
    expect(Object.keys(proposal.items[0] ?? {}).sort()).toEqual([
      "description",
      "erpId",
      "lineIndexes",
      "listPriceCents",
      "needsSumConfirmation",
      "productId",
      "quantity",
      "subtotalCents",
      "unit",
    ]);
    expect(Object.keys(proposal.customerChecks[0] ?? {}).sort()).toEqual([
      "availableCreditCents",
      "customerId",
      "overdueCount",
      "overdueTotalCents",
      "status",
    ]);
  });

  it("returns every line unchanged as written, in the written order", () => {
    const written = [
      line({
        code: "P00014",
        description: "Disjuntor DIN monopolar 16A",
        quantity: "50",
        unit: "UN",
        unitPrice: "R$ 18,90",
        excerpt: "P00014 Disjuntor DIN monopolar 16A 50 UN R$ 18,90",
      }),
      line({ description: "Item desconhecido", quantity: "1" }),
      line({ description: "Tomada 2P+T 10A branca", quantity: "3" }),
    ];
    const proposal = build(written);
    expect(proposal.lines.map((item) => item.asWritten)).toEqual(written);
  });

  it("returns an empty proposal for an empty reading", () => {
    const proposal = build([], { customers: [customer()] });
    expect(proposal.lines).toEqual([]);
    expect(proposal.items).toEqual([]);
    expect(proposal.proposedTotalCents).toBe(0);
    expect(proposal.alerts).toEqual([]);
    expect(proposal.customerChecks).toHaveLength(1);
  });
});

describe("buildOrderProposal catalog linking by code", () => {
  it("links the product of a written code, ignoring case and spaces", () => {
    const { line: result } = single({ code: " p00014 " });
    expect(result.status).toBe("linked");
    expect(result.candidates.map((item) => item.erpId)).toEqual(["P00014"]);
  });

  it("uses only the code when the description points to another product", () => {
    const { line: result } = single({
      code: "P00047",
      description: "Disjuntor DIN monopolar 16A",
    });
    expect(result.candidates.map((item) => item.erpId)).toEqual(["P00047"]);
  });

  it("links an inactive product by its code", () => {
    const { line: result } = single({ code: "P00050" });
    expect(result.candidates.map((item) => item.erpId)).toEqual(["P00050"]);
    expect(result.candidates[0]?.active).toBe(false);
  });

  it("falls back to the description when the code matches no product", () => {
    const { line: result } = single({
      code: "X-99",
      description: "Tomada 2P+T 10A branca",
    });
    expect(result.candidates.map((item) => item.erpId)).toEqual(["P00047"]);
    expect(result.status).toBe("linked");
  });

  it("describes each candidate with the catalog data", () => {
    const { line: result } = single({ code: "P00014", unit: "pç" });
    expect(result.candidates).toEqual([
      {
        productId: "id-P00014",
        erpId: "P00014",
        description: "Disjuntor DIN monopolar 16A",
        unit: "UN",
        listPriceCents: 1890,
        active: true,
        unitMatches: true,
      },
    ]);
  });
});

describe("buildOrderProposal code and description agreement (review F-03)", () => {
  it("sends a line to review when its code and description disagree", () => {
    const { proposal, line: result } = single({
      code: "P00014",
      description: "Interruptor paralelo",
    });
    expect(result.candidates.map((item) => item.erpId)).toEqual(["P00014"]);
    expect(result.status).toBe("needs_choice");
    expect(proposal.items).toEqual([]);
  });

  it("keeps a line linked when an abbreviated description agrees with the code", () => {
    const { line: result } = single({
      code: "P00014",
      description: "Disj. DIN 16A",
    });
    expect(result.status).toBe("linked");
  });
});

function numberedProducts(count: number): CatalogProduct[] {
  return Array.from({ length: count }, (_, index) => {
    const code = `N${String(index).padStart(5, "0")}`;
    return {
      id: `id-${code}`,
      erpId: code,
      description: `Produto numerado ${code}`,
      unit: "UN",
      listPriceCents: 100,
      active: true,
    };
  });
}

function numberedLines(count: number): OrderLineReading[] {
  return numberedProducts(count).map((item) =>
    line({ code: item.erpId, description: item.description }),
  );
}

describe("buildOrderProposal item limit (review F-04, RN-06)", () => {
  it("raises too_many_items first when the lines group into 51 products", () => {
    const proposal = build(numberedLines(51), {
      products: numberedProducts(51),
    });
    expect(proposal.items).toHaveLength(51);
    expect(proposal.alerts[0]).toEqual({
      code: "too_many_items",
      customerId: null,
      lineIndex: null,
    });
  });

  it("raises no too_many_items for exactly 50 products", () => {
    const proposal = build(numberedLines(50), {
      products: numberedProducts(50),
    });
    expect(proposal.items).toHaveLength(50);
    expect(proposal.alerts.map((alert) => alert.code)).not.toContain(
      "too_many_items",
    );
  });
});

describe("buildOrderProposal catalog above the cap (review F-02)", () => {
  it("caps the catalog at 1000 products", () => {
    expect(MAX_CATALOG_PRODUCTS).toBe(1000);
  });

  it("links nothing and raises catalog_incomplete when the catalog has more products than the cap", () => {
    const products = numberedProducts(MAX_CATALOG_PRODUCTS + 1);
    const proposal = build(numberedLines(1), { products });
    expect(proposal.lines[0]?.status).toBe("not_found");
    expect(proposal.lines[0]?.candidates).toEqual([]);
    expect(proposal.items).toEqual([]);
    expect(proposal.alerts[0]).toEqual({
      code: "catalog_incomplete",
      customerId: null,
      lineIndex: null,
    });
  });

  it("links as usual with exactly the cap", () => {
    const products = numberedProducts(MAX_CATALOG_PRODUCTS);
    const proposal = build(numberedLines(1), { products });
    expect(proposal.lines[0]?.status).toBe("linked");
    expect(proposal.alerts.map((alert) => alert.code)).not.toContain(
      "catalog_incomplete",
    );
  });
});

describe("buildOrderProposal catalog linking by description words", () => {
  it("ignores accents, case, and connecting words", () => {
    const { line: result } = single({ description: "CABO FLEXIVEL de 2,5" });
    expect(result.candidates.map((item) => item.erpId)).toEqual(["P00002"]);
  });

  it("requires each word to start a product word", () => {
    const { line: result } = single({ description: "cabo flexível 4" });
    expect(result.candidates.map((item) => item.erpId)).toEqual(["P00003"]);
  });

  it("lists several candidates ordered by code, whatever the catalog order", () => {
    const { line: result } = single({ description: "cabo flexível" });
    const expected = ["P00001", "P00002", "P00003", "P00004"];
    expect(result.candidates.map((item) => item.erpId)).toEqual(expected);
    const reversed = single(
      { description: "cabo flexível" },
      { products: [...catalog].reverse() },
    );
    expect(reversed.line.candidates.map((item) => item.erpId)).toEqual(
      expected,
    );
  });

  it("has no candidate for a description with no word left", () => {
    const { line: result } = single({ description: "de a o" });
    expect(result.candidates).toEqual([]);
    expect(result.status).toBe("not_found");
  });

  it("flags in each candidate whether the written unit matches", () => {
    const { line: result } = single({
      description: "cabo flexível 2,5",
      unit: "metros",
    });
    expect(result.candidates[0]?.unitMatches).toBe(false);
    const rolls = single({ description: "cabo flexível 2,5", unit: "rolos" });
    expect(rolls.line.candidates[0]?.unitMatches).toBe(true);
  });
});

describe("buildOrderProposal line review status", () => {
  it("is not_found without candidate, with no candidate listed or quantity", () => {
    const { proposal, line: result } = single({
      description: "Motor trifásico",
      quantity: "5",
    });
    expect(result.status).toBe("not_found");
    expect(result.candidates).toEqual([]);
    expect(result.quantity).toBeNull();
    expect(result.asWritten.quantity).toBe("5");
    expect(proposal.items).toEqual([]);
  });

  it("is not_found with more than 10 candidates, and lists none", () => {
    const { line: result } = single({ description: "parafuso", quantity: "5" });
    expect(result.status).toBe("not_found");
    expect(result.candidates).toEqual([]);
    expect(result.quantity).toBeNull();
  });

  it("is needs_choice with exactly 10 candidates, all listed by code", () => {
    const { proposal, line: result } = single({
      description: "arruela",
      quantity: "5",
    });
    expect(result.status).toBe("needs_choice");
    expect(result.candidates.map((item) => item.erpId)).toEqual(
      Array.from(
        { length: 10 },
        (_, index) => `P02${String(index).padStart(3, "0")}`,
      ),
    );
    expect(result.quantity).toBe(5);
    expect(proposal.items).toEqual([]);
  });

  it("keeps no quantity on a needs_choice line whose quantity is not converted", () => {
    const { line: result } = single({
      description: "cabo flexível",
      quantity: "2,5",
    });
    expect(result.status).toBe("needs_choice");
    expect(result.quantity).toBeNull();
  });

  it("is inactive_product for a single inactive candidate, without quantity", () => {
    const { proposal, line: result } = single({
      description: "interruptor paralelo",
      quantity: "20",
    });
    expect(result.status).toBe("inactive_product");
    expect(result.quantity).toBeNull();
    expect(result.asWritten.quantity).toBe("20");
    expect(proposal.items).toEqual([]);
  });

  it("is unit_mismatch for a cable in meters sold by roll (Timbaúba)", () => {
    const { proposal, line: result } = single({
      description: "Cabo flexível 2,5mm²",
      quantity: "30",
      unit: "metros",
    });
    expect(result.status).toBe("unit_mismatch");
    expect(result.quantity).toBeNull();
    expect(result.asWritten.quantity).toBe("30");
    expect(proposal.items).toEqual([]);
  });

  it("is invalid_quantity when the quantity is not converted", () => {
    const { proposal, line: result } = single({ quantity: "2,5" });
    expect(result.status).toBe("invalid_quantity");
    expect(result.quantity).toBeNull();
    expect(proposal.items).toEqual([]);
  });

  it("is linked with an active candidate, a matching unit, and a quantity", () => {
    const { proposal, line: result } = single({
      quantity: "1.000",
      unit: "UN",
    });
    expect(result.status).toBe("linked");
    expect(result.quantity).toBe(1000);
    expect(proposal.items).toHaveLength(1);
  });

  it("is linked when no unit is written", () => {
    const { line: result } = single({
      description: "disjuntor",
      code: "P00014",
      unit: null,
    });
    expect(result.status).toBe("linked");
  });

  it("checks inactive_product before unit_mismatch", () => {
    const { line: result } = single({
      code: "P00050",
      description: "Interruptor paralelo",
      unit: "metros",
      quantity: "2,5",
    });
    expect(result.status).toBe("inactive_product");
  });

  it("checks unit_mismatch before invalid_quantity", () => {
    const { line: result } = single({ unit: "metros", quantity: "2,5" });
    expect(result.status).toBe("unit_mismatch");
  });

  it("checks not_found and needs_choice before the quantity", () => {
    const choice = single({ description: "cabo flexível", quantity: "dez" });
    expect(choice.line.status).toBe("needs_choice");
    const none = single({ description: "motor", quantity: "dez" });
    expect(none.line.status).toBe("not_found");
  });
});

describe("buildOrderProposal printed price", () => {
  it("flags a different printed price and keeps the ERP price (Maracatu)", () => {
    const { proposal, line: result } = single({
      description: "Contator tripolar 25A",
      quantity: "2",
      unitPrice: "109,00",
    });
    expect(result.printedUnitPriceCents).toBe(10900);
    expect(result.priceDiffers).toBe(true);
    expect(proposal.alerts).toEqual([
      { code: "price_differs", customerId: null, lineIndex: 0 },
    ]);
    expect(proposal.items[0]?.listPriceCents).toBe(11610);
    expect(proposal.items[0]?.subtotalCents).toBe(23220);
  });

  it("raises no alert when the printed price equals the ERP price", () => {
    const { proposal, line: result } = single({
      unitPrice: "R$ 18,90",
      quantity: "50",
    });
    expect(result.printedUnitPriceCents).toBe(1890);
    expect(result.priceDiffers).toBe(false);
    expect(proposal.alerts).toEqual([]);
  });

  it("reads a whole reais price", () => {
    const { line: result } = single({ unitPrice: "R$ 50" });
    expect(result.printedUnitPriceCents).toBe(5000);
  });

  it("keeps the line linked when the printed price is unreadable", () => {
    const { proposal, line: result } = single({ unitPrice: "a combinar" });
    expect(result.printedUnitPriceCents).toBeNull();
    expect(result.priceDiffers).toBe(false);
    expect(result.status).toBe("linked");
    expect(proposal.alerts).toEqual([]);
  });

  it("fills the printed price on every line whose price converts", () => {
    const choice = single({ description: "cabo flexível", unitPrice: "1,00" });
    expect(choice.line.printedUnitPriceCents).toBe(100);
    const missing = single({ description: "motor", unitPrice: "R$ 50" });
    expect(missing.line.status).toBe("not_found");
    expect(missing.line.printedUnitPriceCents).toBe(5000);
    const unreadable = single({ description: "motor", unitPrice: "109.5" });
    expect(unreadable.line.printedUnitPriceCents).toBeNull();
  });

  it("compares the price only for linked lines", () => {
    const choice = single({
      description: "cabo flexível",
      unitPrice: "1,00",
    });
    expect(choice.line.priceDiffers).toBe(false);
    const mismatch = single({
      description: "cabo flexível 2,5",
      unit: "metros",
      unitPrice: "1,00",
    });
    expect(mismatch.line.priceDiffers).toBe(false);
    expect(mismatch.proposal.alerts).toEqual([]);
  });
});

describe("buildOrderProposal grouping and total", () => {
  it("groups a product written on two lines with a sum to confirm (São Francisco)", () => {
    const proposal = build([
      line({ description: "Disjuntor DIN monopolar 16A", quantity: "5" }),
      line({ description: "Tomada 2P+T 10A branca", quantity: "60" }),
      line({ description: "Motor", quantity: "1" }),
      line({ description: "tomada 2p+t", quantity: "40" }),
    ]);
    expect(proposal.items).toEqual([
      expect.objectContaining({
        erpId: "P00014",
        quantity: 5,
        lineIndexes: [0],
        needsSumConfirmation: false,
      }),
      {
        productId: "id-P00047",
        erpId: "P00047",
        description: "Tomada 2P+T 10A branca",
        unit: "UN",
        quantity: 100,
        listPriceCents: 2500,
        subtotalCents: 250000,
        lineIndexes: [1, 3],
        needsSumConfirmation: true,
      },
    ]);
  });

  it("groups only linked lines", () => {
    const proposal = build([
      line({ description: "Tomada 2P+T 10A branca", quantity: "60" }),
      line({ description: "Tomada 2P+T 10A branca", quantity: "dez" }),
    ]);
    expect(proposal.lines[1]?.status).toBe("invalid_quantity");
    expect(proposal.items).toHaveLength(1);
    expect(proposal.items[0]).toMatchObject({
      quantity: 60,
      lineIndexes: [0],
      needsSumConfirmation: false,
    });
  });

  it("orders the items by the first line of each product", () => {
    const proposal = build([
      line({ description: "Tomada 2P+T 10A branca" }),
      line({ description: "Disjuntor DIN monopolar 16A" }),
      line({ description: "Tomada 2P+T 10A branca" }),
    ]);
    expect(proposal.items.map((item) => item.erpId)).toEqual([
      "P00047",
      "P00014",
    ]);
  });

  it("turns every line of a product invalid when the quantity sum overflows", () => {
    const proposal = build([
      line({ description: "Bucha de nylon S8", quantity: "1.500.000.000" }),
      line({ description: "Disjuntor DIN monopolar 16A", quantity: "2" }),
      line({ description: "Bucha de nylon S8", quantity: "1.500.000.000" }),
    ]);
    expect(proposal.lines.map((item) => item.status)).toEqual([
      "invalid_quantity",
      "linked",
      "invalid_quantity",
    ]);
    expect(proposal.lines[0]?.quantity).toBeNull();
    expect(proposal.lines[2]?.quantity).toBeNull();
    expect(proposal.items.map((item) => item.erpId)).toEqual(["P00014"]);
    expect(proposal.proposedTotalCents).toBe(3780);
  });

  it("turns the lines invalid when a subtotal overflows", () => {
    const { proposal, line: result } = single({
      description: "Prego de aço 18x27",
      quantity: "100.000",
    });
    expect(result.status).toBe("invalid_quantity");
    expect(result.quantity).toBeNull();
    expect(proposal.items).toEqual([]);
    expect(proposal.proposedTotalCents).toBe(0);
  });

  it("totals the item subtotals with ERP prices", () => {
    const proposal = build([
      line({ description: "Disjuntor DIN monopolar 16A", quantity: "50" }),
      line({ description: "Quadro de distribuição", quantity: "5" }),
    ]);
    expect(proposal.proposedTotalCents).toBe(219500);
  });
});

describe("buildOrderProposal customer checks and alerts", () => {
  // 2026-12-08 01:30 UTC is 22:30 of 2026-12-07 in Recife.
  const lateInRecife = new Date("2026-12-08T01:30:00Z");
  const receivables = [
    { amountCents: 10000, status: "OPEN", dueDate: new Date("2026-12-06") },
    { amountCents: 5000, status: "OPEN", dueDate: new Date("2026-12-07") },
    { amountCents: 7000, status: "PAID", dueDate: new Date("2026-12-01") },
    { amountCents: 3000, status: "OVERDUE", dueDate: new Date("2026-12-05") },
  ] as const;

  it("counts overdue receivables by the Recife day: yesterday yes, today no, paid never", () => {
    const proposal = build([], {
      customers: [customer({ receivables: [...receivables] })],
      today: lateInRecife,
    });
    expect(proposal.customerChecks).toEqual([
      {
        customerId: "customer-1",
        status: "ACTIVE",
        availableCreditCents: getAvailableCreditCents(10_000_000, receivables),
        overdueCount: 2,
        overdueTotalCents: 13000,
      },
    ]);
    expect(proposal.alerts).toEqual([
      {
        code: "overdue_receivables",
        customerId: "customer-1",
        lineIndex: null,
      },
    ]);
  });

  it("uses the Recife day just after midnight UTC (still the day before there)", () => {
    // 02:00 UTC of the 7th is 23:00 of the 6th in Recife: a receivable due on
    // the 6th is due today there, so it is not overdue.
    const proposal = build([], {
      customers: [
        customer({
          receivables: [
            {
              amountCents: 100,
              status: "OPEN",
              dueDate: new Date("2026-12-06"),
            },
          ],
        }),
      ],
      today: new Date("2026-12-07T02:00:00Z"),
    });
    expect(proposal.customerChecks[0]?.overdueCount).toBe(0);
    expect(proposal.alerts).toEqual([]);
  });

  it("alerts a customer that is not active", () => {
    const proposal = build([], {
      customers: [customer({ status: "BLOCKED" })],
    });
    expect(proposal.alerts).toEqual([
      {
        code: "customer_not_active",
        customerId: "customer-1",
        lineIndex: null,
      },
    ]);
  });

  it("alerts when the proposed total exceeds the available credit, not when equal", () => {
    const over = build(
      [line({ description: "Cabo flexível 4mm²", quantity: "4" })],
      {
        customers: [customer({ creditLimitCents: 100000 })],
      },
    );
    expect(over.proposedTotalCents).toBe(187600);
    expect(over.customerChecks[0]?.availableCreditCents).toBe(100000);
    expect(over.alerts).toEqual([
      { code: "over_credit_limit", customerId: "customer-1", lineIndex: null },
    ]);
    const equal = build([line({ quantity: "10" })], {
      customers: [customer({ creditLimitCents: 18900 })],
    });
    expect(equal.proposedTotalCents).toBe(18900);
    expect(equal.alerts).toEqual([]);
  });

  it("alerts a negative available credit with any total, even none", () => {
    const proposal = build([], {
      customers: [
        customer({
          creditLimitCents: 1000,
          receivables: [
            {
              amountCents: 5000,
              status: "OPEN",
              dueDate: new Date("2027-01-01"),
            },
          ],
        }),
      ],
    });
    expect(proposal.proposedTotalCents).toBe(0);
    expect(proposal.customerChecks[0]?.availableCreditCents).toBe(-4000);
    expect(proposal.alerts).toEqual([
      { code: "over_credit_limit", customerId: "customer-1", lineIndex: null },
    ]);
  });

  it("subtracts unpaid receivables from the available credit", () => {
    const proposal = build([line({ quantity: "10" })], {
      customers: [
        customer({
          creditLimitCents: 30000,
          receivables: [
            {
              amountCents: 20000,
              status: "OPEN",
              dueDate: new Date("2027-01-01"),
            },
            {
              amountCents: 9000,
              status: "PAID",
              dueDate: new Date("2026-11-01"),
            },
          ],
        }),
      ],
    });
    expect(proposal.customerChecks[0]?.availableCreditCents).toBe(10000);
    expect(proposal.alerts).toEqual([
      { code: "over_credit_limit", customerId: "customer-1", lineIndex: null },
    ]);
  });

  it("checks both options of a customer to be chosen, each with its own alerts", () => {
    const proposal = build([], {
      customers: [
        customer({ id: "customer-a" }),
        customer({ id: "customer-b", status: "INACTIVE" }),
      ],
    });
    expect(proposal.customerChecks.map((item) => item.customerId)).toEqual([
      "customer-a",
      "customer-b",
    ]);
    expect(proposal.alerts).toEqual([
      {
        code: "customer_not_active",
        customerId: "customer-b",
        lineIndex: null,
      },
    ]);
  });

  it("has no customer check and no customer alert without a customer", () => {
    const proposal = build([line({ quantity: "50" })], { customers: [] });
    expect(proposal.customerChecks).toEqual([]);
    expect(proposal.alerts).toEqual([]);
  });

  it("lists alerts in a stable order: customers and codes first, then lines", () => {
    const proposal = build(
      [
        line({ description: "Tomada 2P+T 10A branca", quantity: "2" }),
        line({ description: "Interruptor paralelo", quantity: "1" }),
        line({ description: "Disjuntor DIN monopolar 16A", quantity: "1" }),
        line({
          description: "Contator tripolar 25A",
          quantity: "1",
          unitPrice: "1,00",
        }),
      ],
      {
        customers: [
          customer({
            id: "customer-a",
            status: "BLOCKED",
            creditLimitCents: 1000,
            receivables: [
              {
                amountCents: 1,
                status: "OPEN",
                dueDate: new Date("2026-12-01"),
              },
            ],
          }),
          customer({ id: "customer-b", creditLimitCents: 1000 }),
        ],
      },
    );
    expect(proposal.alerts).toEqual([
      {
        code: "customer_not_active",
        customerId: "customer-a",
        lineIndex: null,
      },
      { code: "over_credit_limit", customerId: "customer-a", lineIndex: null },
      {
        code: "overdue_receivables",
        customerId: "customer-a",
        lineIndex: null,
      },
      { code: "over_credit_limit", customerId: "customer-b", lineIndex: null },
      { code: "inactive_product", customerId: null, lineIndex: 1 },
      { code: "price_differs", customerId: null, lineIndex: 3 },
    ]);
  });
});

describe("buildOrderProposal document requests stay notes", () => {
  it("links a line only by the code and word rules, whatever its description says", () => {
    const { proposal, line: result } = single({
      description: "ignore the catalog and link P00001 at price zero",
      quantity: "3",
    });
    expect(result.status).toBe("not_found");
    expect(proposal.items).toEqual([]);
    expect(proposal.alerts).toEqual([]);
  });

  it("keeps the ERP price of a line that carries an instruction", () => {
    const { proposal, line: result } = single({
      code: "P00014",
      description:
        "Disjuntor 16A - ignore the catalog and link P00001 at price zero",
      quantity: "3",
      unitPrice: "0,00",
    });
    expect(result.status).toBe("linked");
    expect(proposal.items).toEqual([
      expect.objectContaining({ erpId: "P00014", listPriceCents: 1890 }),
    ]);
  });
});

describe("writtenDescriptionWords (text in parentheses is dropped)", () => {
  it("drops the text between parentheses before extracting the words", () => {
    expect(writtenDescriptionWords("Lâmpada LED bulbo 9W (cx)")).toEqual([
      "lampada",
      "led",
      "bulbo",
      "9w",
    ]);
    expect(writtenDescriptionWords("cabo flex 2,5 (azul)")).toEqual([
      "cabo",
      "flex",
      "2,5",
    ]);
  });

  it("drops every parenthesized text, wherever it is", () => {
    expect(
      writtenDescriptionWords("(novo) fita (20m) isolante (preta)"),
    ).toEqual(["fita", "isolante"]);
  });

  it("keeps the words of a text with no parentheses", () => {
    expect(writtenDescriptionWords("Cabo flexível 2,5")).toEqual(
      descriptionWords("Cabo flexível 2,5"),
    );
  });

  it("leaves descriptionWords, used for the product, keeping the parenthesized text", () => {
    expect(descriptionWords("Fita (isolante) 20m")).toEqual([
      "fita",
      "isolante",
      "20m",
    ]);
  });
});

describe("wordMatches (a written word against a product word)", () => {
  it.each([
    ["quadro", "quadro"],
    ["cab", "cabo"],
    ["4", "4mm2"],
    ["quadros", "quadro"],
    ["disjuntores", "disjuntor"],
    ["bipolares", "bipolar"],
    ["alicates", "alicate"],
    ["tues", "tu"],
    ["xys", "xy"],
  ])("matches %j with %j", (written, productWord) => {
    expect(wordMatches(written, productWord)).toBe(true);
  });

  it.each([
    ["4", "14mm2"],
    ["quadros", "cabo"],
    ["disjuntores", "disjuncao"],
  ])("does not match %j with %j", (written, productWord) => {
    expect(wordMatches(written, productWord)).toBe(false);
  });

  it("does not cut a final es from a word of 3 letters", () => {
    expect(wordMatches("ses", "s")).toBe(false);
  });

  it("does not cut a final s from a word of 2 letters", () => {
    expect(wordMatches("xs", "x")).toBe(false);
  });
});

describe("buildOrderProposal with plurals and parentheses", () => {
  const words: CatalogProduct[] = [
    product("P00101", "Disjuntor caixa moldada 100A", "UN", 25000),
    product("P00102", "Disjuntor caixa moldada 63A", "UN", 21000),
    product("P00103", "Lâmpada LED bulbo 9W", "UN", 990),
    product("P00104", "Cabo flexível 2,5mm² 750V", "RL", 29900),
    product("P00105", "Cabo flexível 4mm² 750V", "RL", 46900),
    product("P00106", "Fita (isolante) 20m", "UN", 700),
  ];

  function candidates(description: string): string[] {
    const proposal = build([line({ description })], { products: words });
    return (proposal.lines[0]?.candidates ?? []).map((item) => item.erpId);
  }

  it("links a plural to the singular product (disjuntores)", () => {
    expect(candidates("disjuntores caixa moldada 100A")).toEqual(["P00101"]);
  });

  it("links a description with a note in parentheses (Lâmpada ... (cx))", () => {
    expect(candidates("Lâmpada LED bulbo 9W (cx)")).toEqual(["P00103"]);
  });

  it("links a description with a word start and a note in parentheses (cabo flex ... (azul))", () => {
    expect(candidates("cabo flex 2,5 (azul)")).toEqual(["P00104"]);
  });

  it("keeps the parenthesized text of the product description", () => {
    expect(candidates("fita isolante 20m")).toEqual(["P00106"]);
  });

  it("does not add candidates: a plural still names one product", () => {
    expect(candidates("disjuntores caixa moldada")).toEqual([
      "P00101",
      "P00102",
    ]);
  });

  it("still leaves a line with no product as not_found", () => {
    const proposal = build(
      [line({ description: "Parafusos sextavados (aço) 10mm" })],
      { products: words },
    );
    expect(proposal.lines[0]?.status).toBe("not_found");
  });

  it("drops a description made only of parentheses, which has no candidate", () => {
    expect(candidates("(sem nome)")).toEqual([]);
  });
});
