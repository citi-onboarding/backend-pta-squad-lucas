// The CSV files of the list exports (change s3-12-csv-export): ";" separated,
// UTF-8 with a byte order mark so spreadsheets read the accents, CRLF-ended
// rows and RFC 4180 quoting. No module import: every export shares this.

// The most data rows one export holds, counted after the user's scope.
export const CSV_EXPORT_MAX_ROWS = 5000;

// An export reads one row beyond the limit: that row only tells whether the
// file was cut, and is dropped.
export const CSV_EXPORT_READ_LIMIT = CSV_EXPORT_MAX_ROWS + 1;

export function cutAtExportLimit<T>(rows: readonly T[]): {
  rows: T[];
  truncated: boolean;
} {
  return {
    rows: rows.slice(0, CSV_EXPORT_MAX_ROWS),
    truncated: rows.length > CSV_EXPORT_MAX_ROWS,
  };
}

const BYTE_ORDER_MARK = "﻿";
const SEPARATOR = ";";
const LINE_END = "\r\n";

// A value the export formatted itself, such as a date or an amount. It is
// written without the formula guard, so a negative amount stays a number.
export interface CsvLiteral {
  readonly literal: string;
}

// A plain string is text from the data and always passes the formula guard.
export type CsvCell = string | CsvLiteral;

export function csvLiteral(value: string): CsvLiteral {
  return { literal: value };
}

// A spreadsheet runs a cell starting with = + - or @ as a formula, also after
// leading spaces or control characters, and a leading tab or carriage return
// can start one too (OWASP CSV injection).
const FORMULA_START = /^(?:[\t\r]|[\s\p{Cc}]*[=+\-@])/u;
const NEEDS_QUOTES = /[;"\r\n]/;

function guardFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

function quote(value: string): string {
  return NEEDS_QUOTES.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function field(cell: CsvCell): string {
  return quote(typeof cell === "string" ? guardFormula(cell) : cell.literal);
}

function line(cells: readonly CsvCell[]): string {
  return cells.map(field).join(SEPARATOR) + LINE_END;
}

export function toCsv(
  header: readonly string[],
  rows: readonly (readonly CsvCell[])[],
): string {
  return BYTE_ORDER_MARK + [header, ...rows].map(line).join("");
}

// RN-13: amounts are stored in cents and shown in reais as 12.500,00. Integer
// arithmetic, so no floating point rounding.
export function formatReais(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError("Amount in cents must be a safe integer.");
  }
  const absolute = Math.abs(cents);
  const reais = String(Math.trunc(absolute / 100)).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ".",
  );
  const centavos = String(absolute % 100).padStart(2, "0");
  return `${cents < 0 ? "-" : ""}${reais},${centavos}`;
}

// The calendar day of an instant in America/Recife (ADR-0007).
const recifeDate = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Recife",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const recifeIsoDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Recife",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

// dd/mm/aaaa.
export function formatRecifeDate(instant: Date): string {
  return recifeDate.format(instant);
}

// "<base>-AAAA-MM-DD.csv", with "-incompleto" before the extension when the
// row limit cut the file.
export function csvFileName(
  base: string,
  now: Date,
  truncated: boolean,
): string {
  return `${base}-${recifeIsoDay.format(now)}${truncated ? "-incompleto" : ""}.csv`;
}
