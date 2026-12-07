const MS_PER_DAY = 86_400_000;

// The calendar day of an instant in Recife, as a local-time Date, which is what
// getContractStatus compares.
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

export function wholeDaysBetween(from: Date, to: Date): number {
  // Both are local midnights; rounding absorbs a daylight-saving hour.
  return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}
