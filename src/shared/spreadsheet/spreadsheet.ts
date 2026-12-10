import ExcelJS from "exceljs";

// The Excel files of the list exports (change s3-12-csv-export, ADR-0020).
// Modules describe columns and rows; this file alone knows the library, the
// cell types and the styling, so a later visual finish changes one place.
// No module import: every export shares this.

export const XLSX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// The most data rows one export holds, counted after the user's scope.
export const EXPORT_MAX_ROWS = 5000;

// An export reads one row beyond the limit: that row only tells whether the
// file was cut, and is dropped.
export const EXPORT_READ_LIMIT = EXPORT_MAX_ROWS + 1;

export function cutAtExportLimit<T>(rows: readonly T[]): {
  rows: T[];
  truncated: boolean;
} {
  return {
    rows: rows.slice(0, EXPORT_MAX_ROWS),
    truncated: rows.length > EXPORT_MAX_ROWS,
  };
}

// One cell of a data row; null is an empty cell. Build them with the
// functions below, which validate and guard the value.
export type SpreadsheetCell =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "reais"; readonly cents: number }
  | { readonly kind: "date"; readonly day: Date }
  | { readonly kind: "wholeNumber"; readonly value: number }
  | null;

export interface SpreadsheetColumn<Row> {
  readonly header: string;
  readonly cell: (row: Row) => SpreadsheetCell;
}

// XML 1.0 cannot hold control characters other than tab, line feed and
// carriage return, and a workbook holding one does not open.
const UNWRITABLE_CONTROL = /[^\P{Cc}\t\n\r]/gu;

// A spreadsheet runs a cell starting with = + - or @ as a formula, also after
// leading spaces or control characters, and a leading tab or carriage return
// can start one too (OWASP formula injection). Text cells are never written as
// formulas; the ' also protects a value copied into another tool.
const FORMULA_START = /^(?:[\t\r]|[\s\p{Cc}]*[=+\-@])/u;

// A workbook keeps a line break as a line feed: XML reads a bare carriage
// return as one, so line breaks are written that way after the guard.
const LINE_BREAK = /\r\n?/g;

export function textCell(value: string): SpreadsheetCell {
  const writable = value.replace(UNWRITABLE_CONTROL, "");
  if (writable === "") {
    return null;
  }
  const guarded = FORMULA_START.test(writable) ? `'${writable}` : writable;
  return { kind: "text", value: guarded.replace(LINE_BREAK, "\n") };
}

// RN-13: amounts are stored in cents and written in reais, as a number.
export function reaisCell(cents: number): SpreadsheetCell {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError("Amount in cents must be a safe integer.");
  }
  return { kind: "reais", cents };
}

const recifeIsoDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Recife",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

// The calendar day of the instant in America/Recife (ADR-0007), as UTC
// midnight of that day: a workbook date has no time zone, and the library
// writes a date by its UTC value, so the day never shifts.
export function dateCell(instant: Date): SpreadsheetCell {
  return {
    kind: "date",
    day: new Date(`${recifeIsoDay.format(instant)}T00:00:00.000Z`),
  };
}

// A number such as an ERP order number: sorted as a number, shown without
// separators.
export function wholeNumberCell(value: number | null): SpreadsheetCell {
  return value === null ? null : { kind: "wholeNumber", value };
}

// The amount as Excel in Portuguese shows it, 12.500,00. Integer arithmetic,
// so no floating point rounding. Used to fit the column width.
export function formatReais(cents: number): string {
  const absolute = Math.abs(cents);
  const reais = String(Math.trunc(absolute / 100)).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ".",
  );
  const centavos = String(absolute % 100).padStart(2, "0");
  return `${cents < 0 ? "-" : ""}${reais},${centavos}`;
}

const REAIS_FORMAT = "#,##0.00";
const DATE_FORMAT = "dd/mm/yyyy";
const WHOLE_NUMBER_FORMAT = "0";
const DATE_LENGTH = DATE_FORMAT.length;

const MIN_WIDTH = 10;
const MAX_WIDTH = 60;
const WIDTH_PADDING = 2;

function writeCell(target: ExcelJS.Cell, cell: SpreadsheetCell): void {
  if (cell === null) {
    return;
  }
  switch (cell.kind) {
    case "text":
      // A plain string is always written as a string, never as a formula.
      target.value = cell.value;
      return;
    case "reais":
      target.value = cell.cents / 100;
      target.numFmt = REAIS_FORMAT;
      return;
    case "date":
      target.value = cell.day;
      target.numFmt = DATE_FORMAT;
      return;
    case "wholeNumber":
      target.value = cell.value;
      target.numFmt = WHOLE_NUMBER_FORMAT;
      return;
  }
}

// How many characters the cell shows, to fit the column.
function shownLength(cell: SpreadsheetCell): number {
  if (cell === null) {
    return 0;
  }
  switch (cell.kind) {
    case "text":
      return Math.max(...cell.value.split("\n").map((line) => line.length));
    case "reais":
      return formatReais(cell.cents).length;
    case "date":
      return DATE_LENGTH;
    case "wholeNumber":
      return String(cell.value).length;
  }
}

function fittedWidth(longest: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + WIDTH_PADDING));
}

// One worksheet: a bold header in the first row, one row per record, each
// column fitted to its longest value. Returns the .xlsx bytes.
export async function buildSpreadsheet<Row>(
  sheetName: string,
  columns: readonly SpreadsheetColumn<Row>[],
  rows: readonly Row[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  const longest = columns.map((column) => column.header.length);

  const header = sheet.getRow(1);
  columns.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.value = column.header;
    cell.font = { bold: true };
  });

  rows.forEach((row, rowIndex) => {
    const target = sheet.getRow(rowIndex + 2);
    columns.forEach((column, index) => {
      const cell = column.cell(row);
      writeCell(target.getCell(index + 1), cell);
      longest[index] = Math.max(longest[index] ?? 0, shownLength(cell));
    });
  });

  longest.forEach((length, index) => {
    sheet.getColumn(index + 1).width = fittedWidth(length);
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// "<base>-AAAA-MM-DD.xlsx" with the current day in America/Recife, and
// "-incompleto" before the extension when the row limit cut the file.
export function exportFileName(
  base: string,
  now: Date,
  truncated: boolean,
): string {
  return `${base}-${recifeIsoDay.format(now)}${truncated ? "-incompleto" : ""}.xlsx`;
}
