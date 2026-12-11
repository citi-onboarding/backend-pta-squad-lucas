import type { Stream } from "node:stream";

import ExcelJS from "exceljs";
import type { Test } from "supertest";
import { expect } from "vitest";

import {
  FIRST_DATA_ROW,
  HEADER_ROW,
} from "../../src/shared/spreadsheet/spreadsheet.js";

// Reads an export answer as bytes, so the file is checked as it was sent.
function rawBody(
  response: Stream,
  callback: (error: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => {
    callback(null, Buffer.concat(chunks));
  });
}

export interface XlsxDownload {
  status: number;
  headers: Record<string, string>;
  bytes: Buffer;
}

export async function download(test: Test): Promise<XlsxDownload> {
  const response = await test.buffer(true).parse(rawBody);
  return {
    status: response.status,
    headers: response.headers,
    bytes: response.body as Buffer,
  };
}

// Opens the answer as a workbook with the library that writes it, and returns
// its only worksheet.
export async function openSheet(
  file: XlsxDownload,
): Promise<ExcelJS.Worksheet> {
  expect(file.status).toBe(200);
  expect(file.headers["content-type"]).toBe(
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  // An Office Open XML workbook is a zip file.
  expect([...file.bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  const workbook = new ExcelJS.Workbook();
  // exceljs declares its own global Buffer, which Node's Buffer type no
  // longer matches; the bytes are passed as they are.
  await workbook.xlsx.load(file.bytes as unknown as ExcelJS.Buffer);
  const [sheet, ...others] = workbook.worksheets;
  if (sheet === undefined || others.length > 0) {
    throw new Error("The workbook must hold exactly one worksheet.");
  }
  return sheet;
}

// The table of the worksheet, header first, each cell value or null. The
// banner above the header and the spacer and total rows below are left out.
export function rowsOf(sheet: ExcelJS.Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  for (let row = HEADER_ROW; row <= totalRowNumber(sheet) - 2; row += 1) {
    const values: unknown[] = [];
    for (let column = 1; column <= sheet.columnCount; column += 1) {
      values.push(sheet.getCell(row, column).value ?? null);
    }
    rows.push(values);
  }
  return rows;
}

// One column of the data rows, header left out.
export function columnOf(sheet: ExcelJS.Worksheet, column: number): unknown[] {
  return rowsOf(sheet)
    .slice(1)
    .map((row) => row[column - 1]);
}

// The row of the "Total" label: the last row of the table's frame. A note may
// follow it, so it is not simply the last row of the sheet.
export function totalRowNumber(sheet: ExcelJS.Worksheet): number {
  for (let row = sheet.rowCount; row > HEADER_ROW; row -= 1) {
    if (sheet.getCell(row, 1).value === "Total") {
      return row;
    }
  }
  throw new Error("The worksheet has no total row.");
}

// The cell at a column of the first data row.
export function firstRowCell(
  sheet: ExcelJS.Worksheet,
  column: number,
): ExcelJS.Cell {
  return sheet.getCell(FIRST_DATA_ROW, column);
}

// The text of the banner (title, subtitle) and of the total row.
export function bannerOf(sheet: ExcelJS.Worksheet): {
  title: unknown;
  subtitle: unknown;
} {
  const cell = (row: number) => {
    for (let column = 1; column <= sheet.columnCount; column += 1) {
      const value = sheet.getCell(row, column).value;
      if (value !== null && value !== undefined) {
        return value;
      }
    }
    return null;
  };
  return { title: cell(2), subtitle: cell(3) };
}

export function totalRowOf(sheet: ExcelJS.Worksheet): unknown[] {
  return Array.from({ length: sheet.columnCount }, (_, index) => {
    return sheet.getCell(totalRowNumber(sheet), index + 1).value ?? null;
  });
}

export function fileNameOf(file: XlsxDownload): string | undefined {
  return /^attachment; filename="([^"]+)"$/.exec(
    file.headers["content-disposition"] ?? "",
  )?.[1];
}

// A refused export answers Problem Details and never a file.
export function expectProblem(file: XlsxDownload, status: number): void {
  expect(file.status).toBe(status);
  expect(file.headers["content-type"]).toContain("application/problem+json");
  expect(file.headers["content-disposition"]).toBeUndefined();
  const body = JSON.parse(file.bytes.toString("utf8")) as Record<
    string,
    unknown
  >;
  expect(body).toMatchObject({ status });
  expect(JSON.stringify(body)).not.toMatch(/stack|at .+\.ts/);
}
