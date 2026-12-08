---
change_id: s3-04-triage-contract-proposal
date: 2026-12-06
status: in-progress
owners: [Benja]
tags: [triage, contracts, ai-agent, f20, s3-04, us-020, rn-10, rn-11, rn-19]
related_adrs: [ADR-0007, ADR-0012, ADR-0016]
openspec_change: openspec/changes/s3-04-triage-contract-proposal/
---

# Triage reads a contract and proposes its registration

## Objective

A sales manager who receives a supply contract in PDF has to find the number, dates, notice period, payment terms, and minimum volume by hand. This change lets the triage agent read a contract and propose its registration, with code (not the AI) converting and calculating every value, and adds the manager's explicit Save, `POST /api/v1/contracts` (US-020, `RN-10`, `RN-11`, `RN-19`).

## Change made

Implemented in four Red-Green-Refactor cycles (tasks 2 to 5) and closed in Consolidation (task 6).

- **Shared contract days (cycle 1, D6).** `src/shared/contracts/contract-days.ts` holds `recifeDay`, `storedDay`, and `wholeDaysBetween` (moved from `src/modules/contracts/contract-dates.ts`, now deleted), plus `noticeDeadline` (the one RN-11 subtraction), `formatDay`, `parseDay`, and `toStoredDay`. `contract-status.ts` and `contracts.service.ts` call `noticeDeadline`; the triage proposal uses the same function. Recorded in [ADR-0016](../adr/0016-shared-contract-days-and-end-of-term-rule.md).
- **Pure proposal functions (cycle 2, D3 to D5, D13).** `src/modules/triage/triage-contract-proposal.ts` converts written dates (digits and Portuguese words), a term in months (`endDateFromTerm`, the only place that knows the end-of-term rule), notice days, and Brazilian amounts; applies the most recent amendment per field; and builds the proposal with its warnings. Anything it cannot convert stays `null` with a warning; nothing is guessed.
- **Proposal in the triage result (cycle 3, D1, D2, D7, D12).** The model's final answer gains a `contract` reading copied exactly as written (required when the classification is `contract`, otherwise ignored; a missing or invalid reading gets corrective feedback). A triage classified as `contract` returns `contractProposal` with `asWritten`, `proposed`, and `warnings`; `order` and `other` return `null`. The proposal's customer is decided from the contracting party's CNPJ only, limited by the seller portfolio. No new tool: the four read tools are unchanged.
- **Contract registration (cycle 4, D8 to D11).** `POST /api/v1/contracts`, manager-only (the existing `managerGuard`, which runs before body validation), strict Zod body, `201` with the contract-list entry shape through one shared `toListItem`. The repository maps a unique violation on `number` to `409`, which also covers two concurrent requests. No migration; `file` stays `null`.
- `openapi.json` is regenerated from the Zod schemas.

## Resulting behavior

- A seller or manager who uploads a contract PDF to `POST /api/v1/triage` receives `contractProposal`. `asWritten` repeats what the document says; `proposed` holds `number`, `customer` (a customer decision), `startDate`, `endDate`, `noticeDays`, `noticeDeadline`, `autoRenew`, `hasAmendment`, `paymentTerms`, and `minVolumeCents`; `warnings` lists codes (`missing`, `not_converted`, `end_date_from_term`, `start_date_from_signing`, `amendment_applied`, `amendment_order_uncertain`, `end_before_start`) with the field they concern.
- Dates are `YYYY-MM-DD`. A term in months ends the day before its anniversary (2025-12-10 plus 12 months gives 2026-12-09; 2026-01-31 plus 1 month gives 2026-02-28). A stated end date wins over a term.
- The most recent amendment that states a field wins for the end date and for the minimum volume, separately; `hasAmendment` is true when any amendment is read, and `amendment_applied` marks the fields it changed.
- `autoRenew` is `true` only when the contract states automatic renewal.
- Nothing is stored by a triage. A contract is stored only when a manager calls `POST /api/v1/contracts`: `201` with the list-entry shape, `400` for an invalid body, `401` anonymous, `403` for any role other than `MANAGER`, `404` for an unknown customer, `409` for a number already registered.
- A proposal value never appears in a log.

Answer key, as computed by `buildContractProposal` from the six sample contracts:

| Number      | Start      | End        | Notice | Deadline   | Auto-renew | Amendment | Minimum (cents) |
| ----------- | ---------- | ---------- | ------ | ---------- | ---------- | --------- | --------------- |
| CF-2025-019 | 2025-12-10 | 2026-12-09 | 15     | 2026-11-24 | false      | false     | 3500000         |
| CF-2025-011 | 2025-11-01 | 2026-10-31 | 30     | 2026-10-01 | false      | false     | 7000000         |
| CF-2025-014 | 2025-12-01 | 2026-11-30 | 30     | 2026-10-31 | false      | false     | 4000000         |
| CF-2025-016 | 2025-11-16 | 2027-05-15 | 30     | 2027-04-15 | false      | true      | 5500000         |
| CF-2026-002 | 2026-01-15 | 2027-01-14 | 30     | 2026-12-15 | false      | false     | 6000000         |
| CF-2026-005 | 2026-03-01 | 2027-02-28 | 60     | 2026-12-30 | true       | false     | 5000000         |

## Impact

- **API:** additive `contractProposal` field in the `200` body of `POST /api/v1/triage` (a client that ignores unknown fields is unaffected; a client that validates the whole body strictly must accept it); new `POST /api/v1/contracts`. `openapi.json` matches the executable contract.
- **Database:** none; no migration.
- **Security and privacy:** the agent gains no write capability and no tool. The document content stays untrusted data; the only write is a manager's request. No proposal value is logged.
- **Business assumption to confirm:** `autoRenew` is proposed `true` only when the contract states automatic renewal. The brief assumed no sample states it, but the scanned Palmares contract CF-2026-005 does ("será renovado automaticamente por igual período"), matching the seed. The other five say renewal depends on an amendment.
- **Known limitations:**
  - A customer deleted between the existence check and the insert is not mapped: the foreign-key violation reaches the error handler and the client receives `500`. The window between the two statements is small.
  - `404` and `409` use the `about:blank` problem type with a generic title. The orders API answers its domain conflicts with `urn:distrilux:problem:<id>` types (for example `order-not-editable`) and its `404` with another detail text, so a client that switches on `type` sees a difference.
  - The DistriLux CNPJ printed on the six samples (41.287.553/0001-06) fails its check digits, so the existing CNPJ rules drop it; a valid company CNPJ in a contract would make the top-level triage customer `needs_choice` (ADR-0012 limitation). `proposed.customer` is unaffected.
- **Open questions** Q1 to Q10 in `design.md` (stored file, payment terms as text, amendment history, number comparison, proposal for sellers, and others), each with a default that the specs follow and that the owner confirmed on 2026-12-06.
- **Verification on Windows:** `pnpm format:check` and `pnpm openapi:check` fail on this checkout only because the working copy has CRLF line endings (see Validations executed); the committed content passes both.

## Validations executed

Run on 2026-12-06 on a Windows checkout (Node v26.14.0, pnpm 12.5.1; the repository asks for Node 22, CI uses 22.23.2) with the CI environment variables.

| Command                                                                                | Result                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                                    | exit 1, `Code style issues found in 501 files`: CRLF line endings of the working copy (`core.autocrlf=true`; the index holds LF). Not a content problem |
| `pnpm exec prettier --end-of-line auto --check` on the 32 changed files                | `All matched files use Prettier code style!`                                                                                                            |
| `pnpm typecheck`, `pnpm lint` (inside `pnpm verify`)                                   | clean                                                                                                                                                   |
| `pnpm test`                                                                            | 885 tests in 61 files passing                                                                                                                           |
| `pnpm test:architecture`                                                               | 3 of 3                                                                                                                                                  |
| `openspec validate --all --strict --no-interactive`                                    | `Totals: 28 passed, 0 failed (28 items)`                                                                                                                |
| `pnpm openapi:check` (inside `pnpm verify`)                                            | exit 1 on this checkout (`openapi.json is stale`): byte comparison against a CRLF file. `git show HEAD:openapi.json` equals the generated document      |
| `pnpm skills:check`                                                                    | exit 0 (run on its own, because the `verify` chain stopped at the step before it)                                                                       |
| `pnpm build`                                                                           | exit 0                                                                                                                                                  |
| `pnpm test:coverage`                                                                   | exit 0; 885 tests; statements 97.88 %, branches 95.5 %, functions 98.63 %, lines 97.81 %                                                                |
| `pnpm test:integration`                                                                | exit 0; 620 tests in 33 files (Testcontainers PostgreSQL), including the 15 new ones                                                                    |
| `pnpm exec openspec validate s3-04-triage-contract-proposal --strict --no-interactive` | `Change 's3-04-triage-contract-proposal' is valid`                                                                                                      |

Earlier, per cycle: the shared, contract, and triage unit tests gave identical results under `TZ=UTC`, `TZ=America/Recife`, and `TZ=Asia/Tokyo`. The 15 new integration tests (two in `create-app-triage.integration.test.ts`, the repository and real-session tests of cycle 4) were written in the Red phases but Docker was not available then, so they first ran after Green.

### Review fixes (2026-12-08)

- The minimum volume is read from the amount right after "R$", or from the only amount in digits; a scale word ("mil", "milhão"), another number format, two different amounts, or more than 2.147.483.647 cents give `not_converted`. Before, "Cláusula 5ª - R$ 35.000,00" proposed R$ 5,00 and "R$ 35 mil" proposed R$ 35,00, with no warning.
- A term above 1200 months or a notice above 3650 days gives `not_converted`, so an absurd value in the document no longer raises a `RangeError` that turned the whole triage into a `502`.
- `autoRenew` also requires the renewal clause text.
- The time zone scenario runs in CI: `triage-contract-proposal.time-zone.test.ts` builds the six sample proposals in child processes under `UTC`, `America/Recife` and `Asia/Tokyo`.
- Red: 19 tests failed on the review findings (the time zone test passed from the start: it covers in CI what was checked by hand). Green: `triage-contract-proposal` and time zone 117 of 117; triage, contracts and shared unit tests 645 of 645; `create-app-triage.integration.test.ts` 38 of 38; `pnpm verify` 909 unit tests, `openspec validate --all --strict` 28 of 28 (`openapi:check` stops on the CRLF working copy only; the regenerated document equals the committed one).

## Related artifacts

- Proposal: `openspec/changes/s3-04-triage-contract-proposal/proposal.md`
- Design: `openspec/changes/s3-04-triage-contract-proposal/design.md`
- Specifications: `openspec/changes/s3-04-triage-contract-proposal/specs/contract-proposal/spec.md`, `specs/contract-registration/spec.md`, `specs/document-triage/spec.md`
- Tasks: `openspec/changes/s3-04-triage-contract-proposal/tasks.md`
- ADRs: [ADR-0007](../adr/0007-contract-day-time-zone-convention.md), [ADR-0012](../adr/0012-document-triage-agent-architecture.md), [ADR-0016](../adr/0016-shared-contract-days-and-end-of-term-rule.md)

## Usage

A seller or manager uploads a contract PDF to `POST /api/v1/triage` and reads `contractProposal`. A manager reviews and corrects the values and saves them with `POST /api/v1/contracts`, sending `number`, `customerId`, `startDate`, `endDate`, `noticeDays`, `autoRenew`, `paymentTerms`, `minVolumeCents`, and `hasAmendment`. The request carries no triage id: the server keeps no proposal.

## Implementation notes

- The six sample contracts are already in the seed, so saving one of them in a seeded database answers `409`. Demos and tests use a database without that number.
- The Palmares PDF is a scanned image with no text layer; its values were read from the image during planning and match the seed. They were not verified by the task author.
- `src/modules/contracts/contract-dates.ts` no longer exists; ADR-0007 still names it, and ADR-0016 records where the helpers live now.
- The change is not archived. Archiving needs the owner's explicit confirmation immediately before it.
