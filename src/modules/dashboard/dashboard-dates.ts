import { addDays, format, startOfWeek } from "date-fns";

export const ERP_CUTOFF_DAY = new Date(2026, 9, 1); // 2026-10-01
export const PRE_CUTOFF_LAST_DAY = new Date(2026, 8, 30); // 2026-09-30

// Recife has used UTC-03:00 throughout the reporting window (2025 onward).
export function recifeDayStart(day: Date): Date {
  return new Date(`${format(day, "yyyy-MM-dd")}T00:00:00-03:00`);
}

export function normalizeCalendarDay(day: Date): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate());
}

export function formatStoredUtcDay(stored: Date): string {
  const year = String(stored.getUTCFullYear()).padStart(4, "0");
  const month = String(stored.getUTCMonth() + 1).padStart(2, "0");
  const day = String(stored.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function recifeCalendarDay(instant: Date): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Recife",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return new Date(part("year"), part("month") - 1, part("day"));
}

export function parseIsoCalendarDay(isoDate: string): Date {
  const [yearText, monthText, dayText] = isoDate.split("-");
  return new Date(Number(yearText), Number(monthText) - 1, Number(dayText));
}

// Single source of truth for week start and end (Monday through Sunday).
export function computeWeekBounds(referenceDay: Date): {
  weekStart: Date;
  weekEnd: Date;
} {
  const normalizedDay = normalizeCalendarDay(referenceDay);
  const weekStart = startOfWeek(normalizedDay, { weekStartsOn: 1 });
  const weekEnd = addDays(weekStart, 6);
  return { weekStart, weekEnd };
}
