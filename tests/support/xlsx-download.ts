import type { Stream } from "node:stream";

import ExcelJS from "exceljs";
import type { Test } from "supertest";
import { expect } from "vitest";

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

// Every row of the worksheet, header first, each cell value or null.
export function rowsOf(sheet: ExcelJS.Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  for (let row = 1; row <= sheet.rowCount; row += 1) {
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
