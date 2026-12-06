import { format, subDays } from "date-fns";

// Contract calendar days as ADR-0007 defines them: a day is the local-time
// midnight of that calendar day, "today" is the day in America/Recife, and a
// stored date is read and written by its UTC calendar day. Shared so every
// module computes contract days and the notice deadline (RN-11) the same way.

const MS_PER_DAY = 86_400_000;

// The calendar day of an instant in Recife.
export function recifeDay(instant: Date): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Recife",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  return new Date(part("year"), part("month") - 1, part("day"));
}

// Stored dates are UTC-midnight calendar days; read them by their UTC day so the
// server time zone never moves them.
export function storedDay(stored: Date): Date {
  return new Date(
    stored.getUTCFullYear(),
    stored.getUTCMonth(),
    stored.getUTCDate(),
  );
}

// A YYYY-MM-DD calendar day, already validated, as local midnight: a date-time
// without an offset is read in local time.
export function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

// The value to store for a calendar day: its UTC midnight.
export function toStoredDay(day: Date): Date {
  return new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));
}

export function wholeDaysBetween(from: Date, to: Date): number {
  // Both are local midnights; rounding absorbs a daylight-saving hour.
  return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}

// RN-11: the end date minus the notice days, in calendar days.
export function noticeDeadline(endDate: Date, noticeDays: number): Date {
  return subDays(endDate, noticeDays);
}

export function formatDay(day: Date): string {
  return format(day, "yyyy-MM-dd");
}
