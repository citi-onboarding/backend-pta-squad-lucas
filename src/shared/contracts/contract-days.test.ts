import { describe, expect, it } from "vitest";

import {
  formatDay,
  noticeDeadline,
  parseDay,
  recifeDay,
  storedDay,
  toStoredDay,
  wholeDaysBetween,
} from "./contract-days.js";

// A calendar day as ADR-0007 handles it: local midnight of that day. Month is
// 1-based here to keep the cases readable.
function day(year: number, month: number, date: number): Date {
  return new Date(year, month - 1, date);
}

describe("recifeDay", () => {
  it("is the calendar day in Recife, even when UTC is already the next day", () => {
    // 22:30 on 2026-11-22 in Recife.
    expect(recifeDay(new Date("2026-11-23T01:30:00Z"))).toEqual(
      day(2026, 11, 22),
    );
  });

  it("moves to the next day at Recife midnight", () => {
    // 00:00 on 2026-11-23 in Recife.
    expect(recifeDay(new Date("2026-11-23T03:00:00Z"))).toEqual(
      day(2026, 11, 23),
    );
  });
});

describe("storedDay", () => {
  it("reads a stored date by its UTC calendar day", () => {
    expect(storedDay(new Date("2026-12-09T00:00:00.000Z"))).toEqual(
      day(2026, 12, 9),
    );
  });
});

describe("wholeDaysBetween", () => {
  it("counts calendar days forward", () => {
    expect(wholeDaysBetween(day(2026, 11, 22), day(2026, 11, 24))).toBe(2);
  });

  it("is negative when the second day is earlier", () => {
    expect(wholeDaysBetween(day(2026, 11, 22), day(2026, 10, 1))).toBe(-52);
  });
});

describe("noticeDeadline", () => {
  it("subtracts the notice days from the end date (Ipojuca)", () => {
    expect(noticeDeadline(day(2026, 12, 9), 15)).toEqual(day(2026, 11, 24));
  });

  it("crosses a month and a year boundary (Palmares)", () => {
    expect(noticeDeadline(day(2027, 2, 28), 60)).toEqual(day(2026, 12, 30));
  });

  it("is the end date itself for zero notice days", () => {
    expect(noticeDeadline(day(2026, 12, 9), 0)).toEqual(day(2026, 12, 9));
  });
});

describe("formatDay", () => {
  it("writes a calendar day as YYYY-MM-DD", () => {
    expect(formatDay(day(2026, 1, 5))).toBe("2026-01-05");
  });
});

describe("toStoredDay", () => {
  it("stores a calendar day at UTC midnight, whatever the process time zone", () => {
    expect(toStoredDay(day(2026, 12, 9)).toISOString()).toBe(
      "2026-12-09T00:00:00.000Z",
    );
  });

  it("is read back as the same calendar day", () => {
    expect(storedDay(toStoredDay(day(2027, 2, 28)))).toEqual(day(2027, 2, 28));
  });
});

describe("parseDay", () => {
  it("reads YYYY-MM-DD as that calendar day", () => {
    expect(parseDay("2026-12-09")).toEqual(day(2026, 12, 9));
  });

  it("is stored at UTC midnight of the same day", () => {
    expect(toStoredDay(parseDay("2025-12-10")).toISOString()).toBe(
      "2025-12-10T00:00:00.000Z",
    );
  });
});
