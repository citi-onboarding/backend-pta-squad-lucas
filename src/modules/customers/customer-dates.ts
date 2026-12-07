// Calendar days as in ADR-0007: today is the day in America/Recife, and a stored
// date is its UTC day. Both become UTC midnight, so the server time zone and its
// clock changes never move a day. A local copy, since modules cannot import each
// other.
const MS_PER_DAY = 86_400_000;

const recifeDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Recife",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// The stored due date as YYYY-MM-DD.
export function calendarDate(stored: Date): string {
  return stored.toISOString().slice(0, 10);
}

// Zero or less means not overdue: a receivable due today is still open.
export function daysOverdue(dueDate: Date, now: Date): number {
  const today = Date.parse(recifeDay.format(now));
  const due = Date.parse(calendarDate(dueDate));
  return (today - due) / MS_PER_DAY;
}
