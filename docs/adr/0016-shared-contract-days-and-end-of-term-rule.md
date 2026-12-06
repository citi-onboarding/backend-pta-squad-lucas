---
title: ADR-0016
status: proposed
date: 2026-12-06
owners: [Benja]
tags: [contracts, triage, dates, shared, rn-11, rn-19]
supersedes: null
superseded_by: null
---

# 0016: Contract days and the notice deadline live in `src/shared`, and a term in months ends the day before its anniversary

## Context

ADR-0007 fixed how a contract day is read and how "today" is counted, and named the helpers in `src/modules/contracts/contract-dates.ts`. It also listed a consequence: another module that needs the same rule cannot import them, because modules must not import other modules (`tests/architecture/boundaries.test.ts`). Promoting them to `src/shared` was left as a separate decision.

S3-04 is the second consumer. The triage module has to turn what a contract says into calendar days and compute the RN-11 notice deadline (end date minus notice days) for the proposal it shows before the manager saves (US-020, RN-19: dates are computed by code, not by the AI). The contracts module needs the same rule for the list and for the `201` answer of `POST /api/v1/contracts`, and needs to write a day as UTC midnight.

Two problems follow.

- The deadline subtraction already existed twice, once in `contract-status.ts` and once in `contracts.service.ts`. A third copy in the triage module is how the rule drifts apart.
- A contract that states a term in months ("12 (doze) meses, contados da data de sua assinatura") has no end date written. Someone has to define the end date, and the usual shortcut is wrong at month ends: `date-fns` `addMonths` clamps to the last day of the month, so 2026-01-31 plus one month is 2026-02-28, and ending one day before that gives 2026-02-27, a day too early.

## Decision

Contract days and the deadline rule

- The helpers of ADR-0007 move to `src/shared/contracts/contract-days.ts`: `recifeDay`, `storedDay`, and `wholeDaysBetween`. The convention of ADR-0007 does not change: a day is local-midnight `Date` built from the UTC calendar day of a stored value, and "today" is the Recife day from an injected clock.
- The same file adds `noticeDeadline(endDate, noticeDays)`, the one place that knows RN-11 (`subDays`), `formatDay` (`YYYY-MM-DD`), `parseDay` (a validated `YYYY-MM-DD` as local midnight), and `toStoredDay` (UTC midnight, the value any writer stores).
- `contract-status.ts`, `contracts.service.ts`, and the triage proposal all call `noticeDeadline`. No other code subtracts notice days from an end date.
- `getContractStatus` stays in the contracts module, because only that module needs the status.
- `src/modules/contracts/contract-dates.ts` is deleted. Shared contract rules are added to `src/shared/contracts`, never copied into a module.

The end of a term in months

- A term in months ends the day before its anniversary. The anniversary is the same day number `months` later or, when that day does not exist in the target month, the first day of the following month (Código Civil, art. 132, § 3: "no imediato, se faltar exata correspondência"). So 2025-12-10 plus 12 months ends 2026-12-09, 2026-03-01 plus 12 months ends 2027-02-28, 2026-01-31 plus 1 month has anniversary 2026-03-01 and ends 2026-02-28, and 2028-02-29 plus 12 months ends 2029-02-28.
- The rule is written once, in `endDateFromTerm(anchor, months)` of `src/modules/triage/triage-contract-proposal.ts`, the only module that derives an end date from a term. If the rule changes, it changes there.
- The anchor is the stated start date; the signing date is used only when no start is stated, with a warning (`start_date_from_signing`). A computed end carries `end_date_from_term`. An end date that the contract states always wins over a term.
- A term that is not in months or years (for example "365 dias") is not converted; the field stays empty with a warning for the manager to fill in.

## Consequences

### Positive

- One implementation of RN-11 serves the contract list, the registration answer, and the triage proposal, so the three cannot disagree.
- The triage module reuses ADR-0007's convention without importing the contracts module, and the architecture test stays green.
- The term rule has a single owner and a table of tested cases, including 31 January and 29 February anchors.
- The shared helpers have their own unit tests, run under `TZ=UTC`, `TZ=America/Recife`, and `TZ=Asia/Tokyo` with the same results.

### Negative

- `src/shared` now holds contract business rules, following the precedent of `src/shared/credit/available-credit.ts`. A future change to RN-11 touches a shared file that two modules depend on.
- ADR-0007 still names `src/modules/contracts/contract-dates.ts`. It is not rewritten; this record is the pointer to where the helpers live now.
- The fallback of art. 132, § 3 gives an end one day earlier than a calendar-clamping rule for anchors on the 29th to 31st. Contracts signed on those days end on the last day of the shorter month; the manager can correct the proposed value before saving.
- The conversion of a term is limited to months and years written in digits or in common number words. Anything else needs the manager.

## Alternatives considered

### Let the triage module import the contracts module

Breaks the module boundary and `tests/architecture/boundaries.test.ts`. Rejected.

### Copy the subtraction into the triage module

A third copy of RN-11 after two existing ones; the rules drift apart over time. Rejected.

### Leave the deadline out of the proposal

US-020 shows the deadline before saving and RN-19 wants code, not the model, to compute it. Rejected.

### `addMonths(anchor, n)` minus one day

`addMonths` clamps to the last day of the target month, which gives 2026-02-27 for an anchor of 2026-01-31 plus one month. Rejected.

### End date equal to the anniversary

The six sample contracts and the seed end the day before (Ipojuca 2025-12-10 to 2026-12-09). Rejected.

## How to test

- Unit, shared: `src/shared/contracts/contract-days.test.ts` covers `noticeDeadline` (2026-12-09 minus 15 is 2026-11-24, 2027-02-28 minus 60 is 2026-12-30, month and year boundaries), `formatDay`, `parseDay`, `toStoredDay`, and the moved helpers.
- Unit, term rule: `src/modules/triage/triage-contract-proposal.test.ts` covers `endDateFromTerm` for 2025-12-10 plus 12, 2026-03-01 plus 12, 2026-01-31 plus 1, and 2028-02-29 plus 12, and the six sample contracts against the answer key.
- Run the shared, contract, and triage unit tests with `TZ=UTC`, `TZ=America/Recife`, and `TZ=Asia/Tokyo` and expect identical results.
- `pnpm test:architecture` must stay green: no module imports another module.

## References

- [ADR-0007](0007-contract-day-time-zone-convention.md)
- [ADR-0012](0012-document-triage-agent-architecture.md)
- `openspec/changes/s3-04-triage-contract-proposal/design.md` (D4 and D6)
- `docs/changes/s3-04-triage-contract-proposal.md`
