---
change_id: s2-07-revenue-dashboard
date: 2026-12-04
status: in-progress
owners: [Gabriel Stamford]
tags: [dashboard, revenue, receivables, historical-data, erp]
related_adrs: [ADR-0001, ADR-0002, ADR-0004, ADR-0006, ADR-0007, ADR-0008]
openspec_change: openspec/changes/s2-07-revenue-dashboard/
---

# Weekly commercial revenue dashboard endpoint

## Objective

Eliminate manual Monday spreadsheet assembly by serving unified weekly commercial revenue (`F13` / `S2-07`) compared against the previous week and grouped by seller portfolio and customer state (`UF`) without double-counting overlapping historical and ERP receivables (`RN-17`).

## Change made

- Added `src/modules/dashboard/dashboard-dates.ts` isolating Monday-through-Sunday week calculation (`computeWeekBounds`), the `2026-10-01` ERP cutoff (`ERP_CUTOFF_DAY`), and `America/Recife` calendar-day resolution (`ADR-0007`).
- Added `src/modules/dashboard/issued-receivables.ts` (`getIssuedReceivables`) uniting non-reversed `historical_receivables` before `2026-10-01` with synchronized `receivables` from `2026-10-01` onward, checking candidate historical `titleId` values against `receivables.erp_id` so ERP records always win and no receivable is ever counted twice (within a single week or across adjacent weeks).
- Added `src/modules/dashboard/dashboard.repository.ts` (`PrismaDashboardRepository`), `dashboard.service.ts` (`createDashboardService`), `dashboard.schemas.ts`, `dashboard.openapi.ts`, and `dashboard.router.ts`, mounting `GET /api/v1/dashboard/weekly-revenue` in `src/app/create-app.ts` behind `requireRole("MANAGER", "FINANCE")` and regenerating `openapi.json`.

## Resulting behavior

- `GET /api/v1/dashboard/weekly-revenue` (with optional `?weekStart=YYYY-MM-DD`) answers `200` for `MANAGER` and `FINANCE` sessions with `weekStart`, `weekEnd`, `previousWeekStart`, `previousWeekEnd`, `isCurrentWeek`, `totalCents`, `previousWeekCents`, `changePct` (`null` when `previousWeekCents === 0`), `bySeller`, and `byState`.
- September weeks sum non-`REVERSED` `historical_receivables`; October+ weeks sum synchronized `receivables`; weeks crossing `2026-10-01` (`2026-09-28`..`2026-10-04`) combine both sources without double-counting duplicate title numbers.
- Unauthenticated requests answer `401` Problem Details (`WWW-Authenticate: Bearer`), `SELLER` and `ADMIN` sessions answer `403` Problem Details, and invalid query parameters answer `400` Problem Details.

## Impact

- Additive HTTP endpoint `GET /api/v1/dashboard/weekly-revenue` and `WeeklyRevenueResponse` schema in `openapi.json`.
- Zero database schema or migration changes; read-only queries against existing tables. Unique title and customer keys support deduplication and joins, but neither receivable table has an `issued_at` index declared in the repository schema or migrations. The service was measured against the complete local historical load. The integrated local dashboard displayed its data in 1.88 s in an authenticated Chromium smoke check.
- No impact on existing authentication, synchronization, contracts, overdue-customers, orders, or triage modules.

## Validations executed

- `pnpm format:check` reported line-ending differences in the Windows checkout; `pnpm format:check --end-of-line auto` accepted all matched files.
- `pnpm verify` passed type checking and stopped when ESLint scanned JavaScript files under the local Python virtual environment (`data/.venv`). With that directory excluded, `pnpm exec eslint . --ignore-pattern "data/.venv/**"` passed. The remaining checks ran individually: `pnpm test` (644 tests passed), `pnpm test:architecture` (3 tests passed), `pnpm spec:validate` (24 items passed), `pnpm openapi:check`, and `pnpm skills:check`.
- `pnpm build` exited successfully. `pnpm test:coverage` reported 97.56% statement coverage and 97.48% line coverage.
- Fresh PostgreSQL integration: blocked during Testcontainers setup (`Could not find a working container runtime strategy`). The local PostgreSQL reconciliation below ran separately.
- TDD focused tests: Red reported `19 failed (19)`; Green reported `19 passed (19)` across five files. The focused Red excerpt contains counts only.
- TDD PostgreSQL integration: the cutoff scenario failed on the expected week in Red and passed in Green (`1 passed (1)`).
- Local PostgreSQL reconciliation: 40 dashboard service calls matched independent SQL totals for the selected and previous weeks. The sample covered a historical week, the cutoff week, and two ERP weeks. Seller and state subtotals matched the selected-week total on every call.
- Local service timing: 8,216 historical titles (matching the completed [S1-07 load](s1-07-history-load.md)) and 485 synchronized ERP titles. First call: `469.7 ms`; subsequent calls: `20.5 ms` at p95. This measures the service and database, with authentication, HTTP, and browser rendering outside the timing.

- Local browser smoke check: as a manager, opened the dashboard against the local backend and selected 28 September 2026. The displayed total matched the independent SQL total (BRL 435,148.64). The web test suite verifies post-sync refresh using simulated API responses.

## Related artifacts

- Proposal: [proposal.md](../../openspec/changes/s2-07-revenue-dashboard/proposal.md)
- Specification: [spec.md](../../openspec/changes/s2-07-revenue-dashboard/specs/weekly-revenue/spec.md)
- Design: [design.md](../../openspec/changes/s2-07-revenue-dashboard/design.md)
- Tasks: [tasks.md](../../openspec/changes/s2-07-revenue-dashboard/tasks.md)
- Related ADRs: `ADR-0001`, `ADR-0002`, `ADR-0004`, `ADR-0006`, `ADR-0007`, `ADR-0008` (no new ADR required)

## Usage

Authenticated `MANAGER` or `FINANCE` clients call:

- Current week in `America/Recife`: `GET /api/v1/dashboard/weekly-revenue`
- Specific week (normalized to Monday–Sunday): `GET /api/v1/dashboard/weekly-revenue?weekStart=2026-09-28`

## Implementation notes

- Historical receivables with an unknown `customerCode` fall back safely to `seller: null` (`"Sem carteira"`) and `state: "Não informado"` instead of failing the aggregation.
