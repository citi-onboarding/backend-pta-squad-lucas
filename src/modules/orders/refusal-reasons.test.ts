import { describe, expect, it } from "vitest";

import { refusalReasons } from "./refusal-reasons.js";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const PRODUCTS = [FIRST, SECOND];

describe("ERP refusal reasons", () => {
  it.each([
    ["cliente", { code: "customer", productId: null }],
    ["itens", { code: "items", productId: null }],
    ["itens[0].produto", { code: "product", productId: FIRST }],
    ["itens.1.produto", { code: "product", productId: SECOND }],
    ["itens[1].quantidade", { code: "quantity", productId: SECOND }],
    ["itens.0.quantidade", { code: "quantity", productId: FIRST }],
    ["itens[2].produto", { code: "items", productId: null }],
    ["itens.9.quantidade", { code: "items", productId: null }],
    ["observacao", { code: "other", productId: null }],
    ["itens[0].preco", { code: "other", productId: null }],
    ["itens[a].produto", { code: "other", productId: null }],
  ])("maps %s", (field, expected) => {
    expect(refusalReasons([field], PRODUCTS)).toEqual([expected]);
  });

  it("lists each reason once, in the order first seen", () => {
    expect(
      refusalReasons(
        [
          "itens[0].produto",
          "itens.0.produto",
          "cliente",
          "itens[1].produto",
          "cliente",
          "x",
          "y",
        ],
        PRODUCTS,
      ),
    ).toEqual([
      { code: "product", productId: FIRST },
      { code: "customer", productId: null },
      { code: "product", productId: SECOND },
      { code: "other", productId: null },
    ]);
  });

  it("keeps a product and its quantity as separate reasons", () => {
    expect(
      refusalReasons(["itens[0].produto", "itens[0].quantidade"], PRODUCTS),
    ).toEqual([
      { code: "product", productId: FIRST },
      { code: "quantity", productId: FIRST },
    ]);
  });

  it("falls back to a generic reason without fields", () => {
    expect(refusalReasons([], PRODUCTS)).toEqual([
      { code: "other", productId: null },
    ]);
  });
});
