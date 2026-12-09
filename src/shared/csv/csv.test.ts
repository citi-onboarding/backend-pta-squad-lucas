import { describe, expect, it } from "vitest";

import {
  CSV_EXPORT_MAX_ROWS,
  CSV_EXPORT_READ_LIMIT,
  csvFileName,
  cutAtExportLimit,
  csvLiteral,
  formatRecifeDate,
  formatReais,
  toCsv,
} from "./csv.js";

// Change s3-12-csv-export: the CSV format of every list export.
const BOM = "﻿";

function bodyOf(csv: string): string[] {
  expect(csv.startsWith(BOM)).toBe(true);
  return csv.slice(BOM.length).split("\r\n");
}

describe("toCsv format", () => {
  it("starts with the byte order mark, then the header, one CRLF-ended row per record", () => {
    const csv = toCsv(
      ["Código", "Nome"],
      [
        ["C0001", "Alfa"],
        ["C0002", "Beta"],
      ],
    );

    expect(csv).toBe(`${BOM}Código;Nome\r\nC0001;Alfa\r\nC0002;Beta\r\n`);
  });

  it("writes the header only when there is no record", () => {
    expect(toCsv(["Código", "Nome"], [])).toBe(`${BOM}Código;Nome\r\n`);
  });

  it("quotes a field holding the separator and doubles its quotes", () => {
    const [, row] = bodyOf(toCsv(["Nome"], [['Silva; Souza "Filial"']]));

    expect(row).toBe('"Silva; Souza ""Filial"""');
  });

  it.each([
    ["a line feed", "Rua A\nBloco B", '"Rua A\nBloco B"'],
    ["a carriage return", "Rua A\rBloco B", '"Rua A\rBloco B"'],
    ["only quotes", 'Loja "Centro"', '"Loja ""Centro"""'],
  ])("quotes a field holding %s", (_case, value, expected) => {
    const csv = toCsv(["Nome"], [[value]]);

    expect(csv).toBe(`${BOM}Nome\r\n${expected}\r\n`);
  });

  it("writes an empty field for an empty value", () => {
    const [, row] = bodyOf(toCsv(["A", "B", "C"], [["x", "", "z"]]));

    expect(row).toBe("x;;z");
  });
});

describe("formula injection guard", () => {
  it.each(["=", "+", "-", "@"])(
    "puts a ' before a text cell starting with %s",
    (symbol) => {
      const [, row] = bodyOf(toCsv(["Nome"], [[`${symbol}SUM(1,2)`]]));

      expect(row).toBe(`'${symbol}SUM(1,2)`);
    },
  );

  it("guards a customer named with a formula and still quotes it", () => {
    const [, row] = bodyOf(
      toCsv(["Nome"], [['=HYPERLINK("http://example.test")']]),
    );

    expect(row).toBe('"\'=HYPERLINK(""http://example.test"")"');
  });

  it.each([
    ["spaces", "  =1+1", "'  =1+1"],
    ["a non-breaking space", " +1", "' +1"],
    ["a control character", "\u0001-1", "'\u0001-1"],
  ])("guards a symbol that follows only %s", (_case, value, expected) => {
    const [, row] = bodyOf(toCsv(["Nome"], [[value]]));

    expect(row).toBe(expected);
  });

  it("guards a value that starts with a tab", () => {
    const [, row] = bodyOf(toCsv(["Nome"], [["\tcmd"]]));

    expect(row).toBe("'\tcmd");
  });

  it("guards and quotes a value that starts with a carriage return", () => {
    const [, row] = bodyOf(toCsv(["Nome"], [["\rcmd"]]));

    expect(row).toBe('"\'\rcmd"');
  });

  it.each([
    "Construtora Maracatu Ltda",
    "Loja 1 - Centro",
    "contato@example.test",
    "12.345.678/0001-90",
  ])("leaves the ordinary text %s unchanged", (value) => {
    const [, row] = bodyOf(toCsv(["Nome"], [[value]]));

    expect(row).toBe(value);
  });

  it("never guards a value the export formatted itself", () => {
    const [, row] = bodyOf(
      toCsv(["Total", "Nome"], [[csvLiteral("-1.250,00"), "-1.250,00"]]),
    );

    expect(row).toBe("-1.250,00;'-1.250,00");
  });

  it("still quotes a formatted value holding the separator", () => {
    const [, row] = bodyOf(toCsv(["A"], [[csvLiteral("a;b")]]));

    expect(row).toBe('"a;b"');
  });
});

describe("formatReais (RN-13)", () => {
  it.each([
    [0, "0,00"],
    [5, "0,05"],
    [1050, "10,50"],
    [99_999, "999,99"],
    [100_000, "1.000,00"],
    [1_250_000, "12.500,00"],
    [123_456_789, "1.234.567,89"],
    [-1_250_000, "-12.500,00"],
    [-5, "-0,05"],
  ])("writes %i cents as %s", (cents, expected) => {
    expect(formatReais(cents)).toBe(expected);
  });

  it("refuses an amount that is not a safe integer", () => {
    expect(() => formatReais(10.5)).toThrow(RangeError);
    expect(() => formatReais(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

describe("formatRecifeDate", () => {
  it("writes an instant as dd/mm/aaaa", () => {
    expect(formatRecifeDate(new Date("2026-12-04T15:00:00.000Z"))).toBe(
      "04/12/2026",
    );
  });

  it("uses the calendar day in America/Recife", () => {
    expect(formatRecifeDate(new Date("2026-12-05T02:00:00.000Z"))).toBe(
      "04/12/2026",
    );
    expect(formatRecifeDate(new Date("2026-12-05T03:00:00.000Z"))).toBe(
      "05/12/2026",
    );
  });
});

describe("csvFileName", () => {
  it("names the file with the day in America/Recife", () => {
    expect(
      csvFileName("clientes", new Date("2026-12-09T15:00:00.000Z"), false),
    ).toBe("clientes-2026-12-09.csv");
  });

  it("keeps the Recife day late in the evening", () => {
    expect(
      csvFileName("pedidos", new Date("2026-12-10T01:30:00.000Z"), false),
    ).toBe("pedidos-2026-12-09.csv");
  });

  it("marks a cut file with -incompleto", () => {
    expect(
      csvFileName("clientes", new Date("2026-12-09T15:00:00.000Z"), true),
    ).toBe("clientes-2026-12-09-incompleto.csv");
  });
});

describe("export row limit", () => {
  it("is 5,000 rows", () => {
    expect(CSV_EXPORT_MAX_ROWS).toBe(5000);
  });

  it("reads one row beyond the limit", () => {
    expect(CSV_EXPORT_READ_LIMIT).toBe(5001);
  });

  it("drops the row beyond the limit and marks the file as cut", () => {
    const rows = Array.from({ length: 5001 }, (_, index) => index);

    const cut = cutAtExportLimit(rows);

    expect(cut.rows).toHaveLength(5000);
    expect(cut.rows.at(-1)).toBe(4999);
    expect(cut.truncated).toBe(true);
  });

  it("keeps every row at the limit", () => {
    const rows = Array.from({ length: 5000 }, (_, index) => index);

    expect(cutAtExportLimit(rows)).toEqual({ rows, truncated: false });
  });
});
