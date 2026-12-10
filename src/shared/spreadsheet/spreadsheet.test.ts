import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  buildSpreadsheet,
  cutAtExportLimit,
  dateCell,
  EXPORT_MAX_ROWS,
  EXPORT_READ_LIMIT,
  exportFileName,
  formatReais,
  reaisCell,
  textCell,
  wholeNumberCell,
  XLSX_CONTENT_TYPE,
} from "./spreadsheet.js";
import type { SpreadsheetCell, SpreadsheetColumn } from "./spreadsheet.js";

// Change s3-12-csv-export, second version: the Excel file of every list
// export, read back with the same library that writes it.
type Row = SpreadsheetCell[];

function columns(...headers: string[]): SpreadsheetColumn<Row>[] {
  return headers.map((header, index) => ({
    header,
    cell: (row) => row[index] ?? null,
  }));
}

async function readBack(bytes: Buffer) {
  const workbook = new ExcelJS.Workbook();
  // exceljs declares its own global Buffer, which Node's Buffer type no
  // longer matches; the bytes are passed as they are.
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  return workbook;
}

// The only worksheet of the file.
async function onlySheet(bytes: Buffer) {
  const [sheet] = (await readBack(bytes)).worksheets;
  if (sheet === undefined) {
    throw new Error("The workbook holds no worksheet.");
  }
  return sheet;
}

// The values of the first cells of a row.
function rowValues(sheet: ExcelJS.Worksheet, row: number, count: number) {
  return Array.from(
    { length: count },
    (_, index) => sheet.getCell(row, index + 1).value,
  );
}

// One worksheet, one column, one data row: the cell of that row.
async function onlyCell(cell: SpreadsheetCell) {
  const bytes = await buildSpreadsheet("Teste", columns("Valor"), [[cell]]);
  return (await onlySheet(bytes)).getCell("A2");
}

describe("buildSpreadsheet", () => {
  it("writes an Office Open XML workbook (a zip file)", async () => {
    const bytes = await buildSpreadsheet("Clientes", columns("Nome"), []);

    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });

  it("holds one worksheet with the given name", async () => {
    const workbook = await readBack(
      await buildSpreadsheet("Clientes", columns("Nome"), []),
    );

    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      "Clientes",
    ]);
  });

  it("writes the header first, in bold, then one row per record in order", async () => {
    const bytes = await buildSpreadsheet(
      "Clientes",
      columns("Código", "Nome"),
      [
        [textCell("C0001"), textCell("Alfa")],
        [textCell("C0002"), textCell("Beta")],
      ],
    );
    const sheet = await onlySheet(bytes);

    expect(sheet.rowCount).toBe(3);
    expect(rowValues(sheet, 1, 2)).toEqual(["Código", "Nome"]);
    expect(sheet.getCell("A1").font?.bold).toBe(true);
    expect(sheet.getCell("B1").font?.bold).toBe(true);
    expect(rowValues(sheet, 2, 2)).toEqual(["C0001", "Alfa"]);
    expect(rowValues(sheet, 3, 2)).toEqual(["C0002", "Beta"]);
    expect(sheet.getCell("A2").font?.bold).not.toBe(true);
  });

  it("writes the header only when there is no record", async () => {
    const sheet = await onlySheet(
      await buildSpreadsheet("Pedidos", columns("Total"), []),
    );

    expect(sheet.rowCount).toBe(1);
  });

  it("leaves an empty value as an empty cell", async () => {
    const bytes = await buildSpreadsheet("Teste", columns("A", "B", "C"), [
      [textCell("x"), null, textCell("")],
    ]);
    const sheet = await onlySheet(bytes);

    expect(sheet.getCell("B2").type).toBe(ExcelJS.ValueType.Null);
    expect(sheet.getCell("C2").type).toBe(ExcelJS.ValueType.Null);
  });

  it("widens a column to its longest value, beyond the default", async () => {
    const long = "Construtora e Incorporadora Maracatu do Nordeste Ltda";
    const bytes = await buildSpreadsheet("Teste", columns("Nome", "UF"), [
      [textCell(long), textCell("PE")],
    ]);
    const sheet = await onlySheet(bytes);

    expect(sheet.getColumn(1).width).toBe(long.length + 2);
    // A short column keeps a minimum width.
    expect(sheet.getColumn(2).width).toBe(10);
  });

  it("caps the width of a very long column", async () => {
    const bytes = await buildSpreadsheet("Teste", columns("Nome"), [
      [textCell("x".repeat(200))],
    ]);
    const sheet = await onlySheet(bytes);

    expect(sheet.getColumn(1).width).toBe(60);
  });

  it("fits an amount column to the shown amount", async () => {
    const bytes = await buildSpreadsheet("Teste", columns("Total"), [
      [reaisCell(123_456_789_00)],
    ]);
    const sheet = await onlySheet(bytes);

    // "123.456.789,00" is 14 characters.
    expect(sheet.getColumn(1).width).toBe(16);
  });
});

describe("text cells", () => {
  it("are written as text", async () => {
    const cell = await onlyCell(textCell("12.345.678/0001-90"));

    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe("12.345.678/0001-90");
  });

  it("keep leading zeros of a code", async () => {
    const cell = await onlyCell(textCell("00123"));

    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe("00123");
  });

  it.each(["=", "+", "-", "@"])(
    "get a ' before a text starting with %s, and stay text",
    async (symbol) => {
      const cell = await onlyCell(textCell(`${symbol}SUM(1,2)`));

      expect(cell.type).toBe(ExcelJS.ValueType.String);
      expect(cell.value).toBe(`'${symbol}SUM(1,2)`);
      expect(cell.formula).toBeUndefined();
    },
  );

  it("never become a formula, even for a customer named with one", async () => {
    const cell = await onlyCell(textCell('=HYPERLINK("http://example.test")'));

    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe('\'=HYPERLINK("http://example.test")');
    expect(cell.formula).toBeUndefined();
  });

  it.each([
    ["spaces", "  =1+1", "'  =1+1"],
    ["a non-breaking space", " +1", "' +1"],
  ])(
    "get a ' when the symbol follows only %s",
    async (_case, value, expected) => {
      expect((await onlyCell(textCell(value))).value).toBe(expected);
    },
  );

  it("drop a control character a workbook cannot hold, and are still guarded", async () => {
    const cell = await onlyCell(textCell("\u0001-1"));

    expect(cell.value).toBe("'-1");
  });

  // A carriage return is kept as a line feed, the line break of a workbook.
  it.each([
    ["a tab", "\tcmd", "'\tcmd"],
    ["a carriage return", "\rcmd", "'\ncmd"],
  ])("get a ' when they start with %s", async (_case, value, expected) => {
    expect((await onlyCell(textCell(value))).value).toBe(expected);
  });

  it.each([
    "Construtora Maracatu Ltda",
    "Loja 1 - Centro",
    "contato@example.test",
    "12.345.678/0001-90",
  ])("leave the ordinary text %s unchanged", async (value) => {
    expect((await onlyCell(textCell(value))).value).toBe(value);
  });
});

describe("amount cells (RN-13)", () => {
  it.each([
    [1_250_000, 12_500],
    [1050, 10.5],
    [5, 0.05],
    [0, 0],
    [123_456_789, 1_234_567.89],
  ])("write %i cents as the number %d", async (cents, reais) => {
    const cell = await onlyCell(reaisCell(cents));

    expect(cell.type).toBe(ExcelJS.ValueType.Number);
    expect(cell.value).toBe(reais);
    expect(cell.numFmt).toBe("#,##0.00");
  });

  it("write a negative amount as a negative number, without '", async () => {
    const cell = await onlyCell(reaisCell(-1_250_000));

    expect(cell.type).toBe(ExcelJS.ValueType.Number);
    expect(cell.value).toBe(-12_500);
  });

  it("refuse an amount that is not a safe integer", () => {
    expect(() => reaisCell(10.5)).toThrow(RangeError);
    expect(() => reaisCell(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

describe("date cells", () => {
  it("write the day as a date formatted dd/mm/yyyy", async () => {
    const cell = await onlyCell(dateCell(new Date("2026-12-04T15:00:00.000Z")));

    expect(cell.type).toBe(ExcelJS.ValueType.Date);
    expect(cell.value).toEqual(new Date("2026-12-04T00:00:00.000Z"));
    expect(cell.numFmt).toBe("dd/mm/yyyy");
  });

  it("keep the day in America/Recife for an order created at 23:00 there", async () => {
    // 23:00 on 2026-12-04 in Recife, already 2026-12-05 in UTC.
    const cell = await onlyCell(dateCell(new Date("2026-12-05T02:00:00.000Z")));

    expect(cell.value).toEqual(new Date("2026-12-04T00:00:00.000Z"));
  });

  it("move to the next day at midnight in Recife", async () => {
    const cell = await onlyCell(dateCell(new Date("2026-12-05T03:00:00.000Z")));

    expect(cell.value).toEqual(new Date("2026-12-05T00:00:00.000Z"));
  });
});

describe("whole number cells", () => {
  it("write a number shown without separators", async () => {
    const cell = await onlyCell(wholeNumberCell(40123));

    expect(cell.type).toBe(ExcelJS.ValueType.Number);
    expect(cell.value).toBe(40123);
    expect(cell.numFmt).toBe("0");
  });

  it("leave a missing number as an empty cell", async () => {
    const cell = await onlyCell(wholeNumberCell(null));

    expect(cell.type).toBe(ExcelJS.ValueType.Null);
  });
});

describe("formatReais", () => {
  it.each([
    [0, "0,00"],
    [1050, "10,50"],
    [100_000, "1.000,00"],
    [1_250_000, "12.500,00"],
    [-5, "-0,05"],
  ])("shows %i cents as %s", (cents, shown) => {
    expect(formatReais(cents)).toBe(shown);
  });
});

describe("exportFileName", () => {
  it("names the file with the day in America/Recife", () => {
    expect(
      exportFileName("clientes", new Date("2026-12-09T15:00:00.000Z"), false),
    ).toBe("clientes-2026-12-09.xlsx");
  });

  it("keeps the Recife day late in the evening", () => {
    expect(
      exportFileName("pedidos", new Date("2026-12-10T01:30:00.000Z"), false),
    ).toBe("pedidos-2026-12-09.xlsx");
  });

  it("marks a cut file with -incompleto before the extension", () => {
    expect(
      exportFileName("clientes", new Date("2026-12-09T15:00:00.000Z"), true),
    ).toBe("clientes-2026-12-09-incompleto.xlsx");
  });
});

describe("export row limit", () => {
  it("is 5,000 rows, read with one more", () => {
    expect(EXPORT_MAX_ROWS).toBe(5000);
    expect(EXPORT_READ_LIMIT).toBe(5001);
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

describe("content type", () => {
  it("is the Excel workbook type", () => {
    expect(XLSX_CONTENT_TYPE).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  });
});
