import { describe, expect, it } from "vitest";

import { extractValidCnpjs, normalizeCnpj } from "./cnpj.js";

// Real check digits, computed with the official CNPJ algorithm.
const validDigits = "12345678000195";
const validFormatted = "12.345.678/0001-95";
const otherValidDigits = "61636375000137";

describe("normalizeCnpj", () => {
  it("returns the 14 digits of a CNPJ written with punctuation", () => {
    expect(normalizeCnpj(validFormatted)).toBe(validDigits);
  });

  it("returns the same digits when the CNPJ has no punctuation", () => {
    expect(normalizeCnpj(validDigits)).toBe(validDigits);
  });

  it("ignores spaces around and inside the number", () => {
    expect(normalizeCnpj("  12 345 678 0001 95 ")).toBe(validDigits);
  });

  it("rejects a CNPJ whose check digits are wrong", () => {
    expect(normalizeCnpj("12.345.678/0001-96")).toBeNull();
  });

  it.each([
    ["too short", "1234567800019"],
    ["too long", "123456780001950"],
    ["empty", ""],
    ["letters", "ABCDEFGHIJKLMN"],
    ["digits mixed with letters", "12345678000195x"],
  ])("rejects a value that is %s", (_label, value) => {
    expect(normalizeCnpj(value)).toBeNull();
  });

  it("rejects the all-zero CNPJ even though its check digits add up", () => {
    expect(normalizeCnpj("00.000.000/0000-00")).toBeNull();
  });
});

describe("extractValidCnpjs", () => {
  it("keeps only valid CNPJs, as digits", () => {
    expect(
      extractValidCnpjs([validFormatted, "12.345.678/0001-96", "not a cnpj"]),
    ).toEqual([validDigits]);
  });

  it("counts the same CNPJ once, whatever its formatting", () => {
    expect(
      extractValidCnpjs([validFormatted, validDigits, ` ${validFormatted} `]),
    ).toEqual([validDigits]);
  });

  it("keeps distinct CNPJs in the order they first appear", () => {
    expect(extractValidCnpjs([otherValidDigits, validFormatted])).toEqual([
      otherValidDigits,
      validDigits,
    ]);
  });

  it("returns an empty list when nothing is valid or nothing is given", () => {
    expect(extractValidCnpjs([])).toEqual([]);
    expect(extractValidCnpjs(["12.345.678/0001-96"])).toEqual([]);
  });
});
