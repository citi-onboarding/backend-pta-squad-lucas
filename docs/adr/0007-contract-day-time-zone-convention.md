---
title: ADR-0007
status: proposed
date: 2026-11-29
owners: []
tags:
  - contracts
  - time-zone
  - dates
supersedes: null
superseded_by: null
---

# 0007: Contract days are read as UTC calendar days and the query day is counted in America/Recife

## Context

The notice rule of RN-11 works on calendar days: a contract ends on a day, the notice deadline is that day minus the notice period, and the status depends on how today compares with them. Two different kinds of value meet in that calculation.

- Contract dates (`startDate`, `endDate`) are stored as `DateTime`. They are calendar days without a time of day, but the database column carries an instant.
- "Today" comes from a clock, which is an instant. DistriLux works in Recife, which is UTC-3 all year. Between 21:00 and 23:59 in Recife the UTC calendar day is already the next one.

`getContractStatus` compares local-time `Date` values by calendar day. Without an explicit convention the answer would depend on the time zone of the server process: a container in UTC would report an overdue notice three hours early every evening, and a developer machine in Recife would not.

## Decision

- The day of the query is the calendar day in `America/Recife`, obtained from an injected clock (`() => Date`) with `Intl.DateTimeFormat` and `timeZone: "America/Recife"`.
- Stored contract dates are read through their UTC calendar day (`getUTCFullYear`, `getUTCMonth`, `getUTCDate`). The seed and any writer MUST store a contract day at UTC midnight.
- Both values are rebuilt as local-time `Date` values for the same calendar day before any arithmetic, so the server time zone never moves a day.
- The API exposes contract dates as `YYYY-MM-DD` strings, never as date-times.
- The process `TZ` is not set and no time-zone package is added.

Future changes that compare a contract day with "today" MUST reuse this convention (the helpers in `src/modules/contracts/contract-dates.ts`) instead of introducing another one.

## Consequences

### Positive

- The result is the same on any server time zone, including UTC containers.
- Late evening in Recife (for example 22:30 on 2026-11-22, already 2026-11-23 in UTC) is still 2026-11-22 for the status.
- No new dependency and no global process setting.

### Negative

- Every writer of contract dates must store UTC midnight. A date stored at another time of day can show a different day to a reader.
- The convention is specific to Recife (a single fixed-offset zone). Supporting clients in several zones would need a decision per user or per contract.
- The module owns the helpers, so another module that needs the same rule cannot import them (modules must not import other modules). Promoting them to `src/shared` is a separate decision.

## Alternatives considered

### Set the process time zone (`TZ=America/Recife`)

Global, fragile in containers and tests, and it hides the rule in the environment. Rejected.

### Add `date-fns-tz`

A new dependency for a conversion that `Intl` already performs. Rejected.

### Read stored dates in local time

The result would change with the server time zone and a UTC container would shift contract days. Rejected.

## How to test

The clock is injected: `createApp({ now })` and the contracts service receive `() => Date`, so tests pin the instant and no test depends on the real time.

- Unit: with the clock at `2026-11-23T01:30:00Z` (22:30 on 2026-11-22 in Recife) the reference day is 2026-11-22 and the statuses of the six client contracts match the answer key.
- Unit: moving the clock across a Recife midnight changes the status or `daysUntilDeadline` by one day.
- Run the contract tests with different process time zones (for example `TZ=UTC` and `TZ=America/Recife`) and expect the same results.

## References

- `openspec/changes/archive/2026-11-29-add-contract-list/design.md` ("Reference day in America/Recife")
- `openspec/changes/archive/2026-11-29-add-contract-status-calculation/design.md`
- `docs/changes/add-contract-list.md`
