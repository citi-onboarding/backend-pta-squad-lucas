import ExcelJS from "exceljs";

import { LOGO_PNG_BASE64 } from "./logo.js";

// The Excel files of the list exports (change s3-12-csv-export, ADR-0021).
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

// The color a status cell is painted with, so a blocked customer or a refused
// order stands out. Neutral is the quiet gray of a state that needs no action.
export type CellTone = "positive" | "negative" | "warning" | "neutral";

export type CellAlign = "left" | "center" | "right";

export interface SpreadsheetColumn<Row> {
  readonly header: string;
  readonly cell: (row: Row) => SpreadsheetCell;
  readonly tone?: (row: Row) => CellTone | null;
  // Where the header and the values sit in the cell. Text defaults to the left
  // and amounts to the right, always with a small margin; "center" has none.
  readonly align?: CellAlign;
  // Writes the sum of an amount column in the total row.
  readonly sum?: boolean;
}

// What the banner of the sheet says and what its total row counts.
export interface SpreadsheetBanner {
  readonly title: string;
  readonly subtitle: string;
  // The text next to "Total" in the last row, such as "5 clientes".
  readonly totalText: string;
  // A note written under the total row, after one blank row.
  readonly footnote?: string;
}

// The layout of every export: a banner in rows 1 to 4, the header right below
// it in row 5 and the first record in row 6.
export const BANNER_ROWS = 4;
export const HEADER_ROW = 5;
export const FIRST_DATA_ROW = 6;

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

function fittedWidth(longest: number, header: string): number {
  const headerWidth =
    Math.ceil(header.length * HEADER_WIDTH_FACTOR) + HEADER_WIDTH_PADDING;
  return Math.min(
    MAX_WIDTH,
    Math.max(MIN_WIDTH, longest + WIDTH_PADDING, headerWidth),
  );
}

// The alignment of a column: the one it asks for, else the left for text and
// the right for amounts. Dates and numbers sit in the center.
function alignmentOf<Row>(
  column: SpreadsheetColumn<Row>,
  cell: SpreadsheetCell,
): CellAlign {
  if (column.align !== undefined) {
    return column.align;
  }
  if (cell === null || cell.kind === "text") {
    return "left";
  }
  return cell.kind === "reais" ? "right" : "center";
}

const indentOf = (align: CellAlign): number => (align === "center" ? 0 : 1);

const NAVY = "FF0B1633";
const ORANGE = "FFF4A524";
const WHITE = "FFFFFFFF";
const BANNER_SUBTITLE = "FFB8C2D6";
const ZEBRA = "FFF4F6FA";
const GRID = "FFD5DBE5";
// Calibri for the records, Arial for the banner and the header: Arial exists
// on Windows and on Mac.
const FONT = "Calibri";
const HEADING_FONT = "Arial";
// A toned cell is bold, so its column gets a little more room.
const TONE_EXTRA_WIDTH = 3;
// Arial bold is wider than the Calibri the column widths are measured in.
const HEADER_WIDTH_FACTOR = 1.25;
const HEADER_WIDTH_PADDING = 4;
const FOOTNOTE_COLOR = "FF5B6472";

const TONES: Record<CellTone, { fill: string; text: string }> = {
  positive: { fill: "FFE3F4E8", text: "FF1B6B3A" },
  negative: { fill: "FFFDE8E8", text: "FFB42318" },
  warning: { fill: "FFFEF3C7", text: "FF92400E" },
  neutral: { fill: "FFEEF1F5", text: "FF475467" },
};

const LOGO_WIDTH = 158;
const LOGO_HEIGHT = 45;
const LOGO_LEFT = 12;
// Pixels of a column width (Calibri 11) and of one level of indent.
const PIXELS_PER_WIDTH = 7;
const COLUMN_PADDING_PIXELS = 5;
const PIXELS_PER_INDENT = 9;
const MAX_INDENT = 15;

const solid = (argb: string): ExcelJS.Fill => ({
  type: "pattern",
  pattern: "solid",
  fgColor: { argb },
});

const thin = (argb: string): Partial<ExcelJS.Border> => ({
  style: "thin",
  color: { argb },
});

// The calendar day as Excel in Portuguese shows it, dd/mm/aaaa, in Recife.
export function formatDay(instant: Date): string {
  const [year = "", month = "", day = ""] = recifeIsoDay
    .format(instant)
    .split("-");
  return `${day}/${month}/${year}`;
}

// The banner: navy rows with the logo on the left and the title and subtitle
// to its right, closed by an orange line. The text starts in the column where
// the logo ends, pushed by an indent to sit right after it.
function writeBanner(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  banner: SpreadsheetBanner,
  widths: readonly number[],
): void {
  const columnCount = widths.length;
  const heights = [10, 28, 20, 10];
  heights.forEach((height, index) => {
    const row = sheet.getRow(index + 1);
    row.height = height;
    for (let column = 1; column <= columnCount; column += 1) {
      const cell = row.getCell(column);
      cell.fill = solid(NAVY);
    }
  });

  const logoRight = LOGO_LEFT + LOGO_WIDTH + 16;
  let textColumn = columnCount;
  let columnStart = 0;
  let cursor = 0;
  for (let index = 0; index < columnCount; index += 1) {
    const pixels =
      (widths[index] ?? MIN_WIDTH) * PIXELS_PER_WIDTH + COLUMN_PADDING_PIXELS;
    if (cursor + pixels >= logoRight) {
      textColumn = index + 1;
      columnStart = cursor;
      break;
    }
    cursor += pixels;
  }
  const indent = Math.min(
    MAX_INDENT,
    Math.max(0, Math.ceil((logoRight - columnStart) / PIXELS_PER_INDENT)),
  );

  const place = (row: number, text: string, font: Partial<ExcelJS.Font>) => {
    if (textColumn < columnCount) {
      sheet.mergeCells(row, textColumn, row, columnCount);
    }
    const cell = sheet.getCell(row, textColumn);
    cell.value = text;
    cell.font = { name: HEADING_FONT, ...font };
    cell.alignment = { horizontal: "left", vertical: "middle", indent };
  };
  place(2, banner.title, { size: 20, bold: true, color: { argb: WHITE } });
  if (banner.subtitle !== "") {
    place(3, banner.subtitle, { size: 11, color: { argb: BANNER_SUBTITLE } });
  }

  const logo = workbook.addImage({ base64: LOGO_PNG_BASE64, extension: "png" });
  sheet.addImage(logo, {
    tl: {
      col: LOGO_LEFT / (widths[0] ?? MIN_WIDTH) / PIXELS_PER_WIDTH,
      row: 1.2,
    },
    ext: { width: LOGO_WIDTH, height: LOGO_HEIGHT },
  });
}

// One worksheet: the banner with the navy header right below it (an orange
// line under the header), one row per
// record (zebra stripes, fine borders, a colored status), a total row, the
// header frozen. Each column is fitted to its longest value.
// Returns the .xlsx bytes.
export async function buildSpreadsheet<Row>(
  sheetName: string,
  columns: readonly SpreadsheetColumn<Row>[],
  rows: readonly Row[],
  banner: SpreadsheetBanner = {
    title: sheetName,
    subtitle: "",
    totalText: String(rows.length),
  },
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: "frozen", ySplit: HEADER_ROW, showGridLines: false }],
  });
  const longest = columns.map(() => 0);
  const sums = columns.map(() => 0);

  sheet.getRow(HEADER_ROW).height = 24;
  const header = sheet.getRow(HEADER_ROW);
  columns.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.value = column.header;
    cell.font = { name: HEADING_FONT, bold: true, color: { argb: WHITE } };
    cell.fill = solid(NAVY);
    const align = column.align ?? "left";
    cell.alignment = {
      vertical: "middle",
      horizontal: align,
      indent: indentOf(align),
    };
    cell.border = { bottom: { style: "medium", color: { argb: ORANGE } } };
  });

  rows.forEach((row, rowIndex) => {
    const target = sheet.getRow(FIRST_DATA_ROW + rowIndex);
    target.height = 20;
    columns.forEach((column, index) => {
      const cell = column.cell(row);
      const written = target.getCell(index + 1);
      writeCell(written, cell);
      written.font = { name: FONT };
      written.fill = solid(rowIndex % 2 === 1 ? ZEBRA : WHITE);
      written.border = {
        top: thin(GRID),
        left: thin(GRID),
        bottom: thin(GRID),
        right: thin(GRID),
      };
      const align = alignmentOf(column, cell);
      written.alignment = {
        vertical: "middle",
        horizontal: align,
        indent: indentOf(align),
      };
      if (column.sum === true && cell !== null && cell.kind === "reais") {
        sums[index] = (sums[index] ?? 0) + cell.cents;
      }
      const tone = column.tone?.(row);
      if (tone !== undefined && tone !== null && cell !== null) {
        written.fill = solid(TONES[tone].fill);
        written.font = {
          name: FONT,
          bold: true,
          color: { argb: TONES[tone].text },
        };
      }
      longest[index] = Math.max(longest[index] ?? 0, shownLength(cell));
    });
  });

  const spacerRow = FIRST_DATA_ROW + rows.length;
  sheet.getRow(spacerRow).height = 8;
  const totalRow = sheet.getRow(spacerRow + 1);
  totalRow.height = 22;
  columns.forEach((column, index) => {
    const cell = totalRow.getCell(index + 1);
    const align = column.sum === true ? "right" : (column.align ?? "left");
    cell.font = { name: FONT, bold: true };
    cell.alignment = {
      vertical: "middle",
      horizontal: align,
      indent: indentOf(align),
    };
    cell.border = { top: { style: "medium", color: { argb: ORANGE } } };
    cell.fill = solid(WHITE);
    if (column.sum === true) {
      cell.value = (sums[index] ?? 0) / 100;
      cell.numFmt = REAIS_FORMAT;
      longest[index] = Math.max(
        longest[index] ?? 0,
        formatReais(sums[index] ?? 0).length,
      );
    }
  });
  totalRow.getCell(1).value = "Total";
  if (columns.length > 1 && columns[1]?.sum !== true) {
    totalRow.getCell(2).value = banner.totalText;
  }
  if (banner.footnote !== undefined) {
    sheet.getRow(spacerRow + 2).height = 16;
    const note = sheet.getRow(spacerRow + 3).getCell(1);
    note.value = banner.footnote;
    note.font = {
      name: HEADING_FONT,
      italic: true,
      size: 9,
      color: { argb: FOOTNOTE_COLOR },
    };
    note.alignment = { vertical: "middle", horizontal: "left" };
  }

  const widths = longest.map(
    (length, index) =>
      fittedWidth(length, columns[index]?.header ?? "") +
      (columns[index]?.tone === undefined ? 0 : TONE_EXTRA_WIDTH),
  );
  widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });

  writeBanner(workbook, sheet, banner, widths);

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
