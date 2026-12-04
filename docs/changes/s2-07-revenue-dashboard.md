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
- Zero database schema or migration changes; read-only queries against indexed columns on `receivables`, `historical_receivables`, `customers`, and `users`.
- No impact on existing authentication, synchronization, contracts, overdue-customers, orders, or triage modules.

## Validations executed

- `vitest run src/modules/dashboard/*.test.ts src/app/create-app-dashboard.test.ts` — `5 passed (5)`, `19 passed (19)`.
- `vitest run --config vitest.integration.config.ts src/modules/dashboard/dashboard.integration.test.ts` — `1 passed (1)` against PostgreSQL 17 (`Testcontainers`).
- `pnpm typecheck` (`tsc --noEmit`) and `pnpm build` (`tsc -p tsconfig.build.json`) — exited `0`.
- `eslint .` and `vitest run tests/architecture` — `0` errors, `3 passed (3)`.
- `vitest run --coverage --exclude '**/*.integration.test.ts'` — `53 passed (53)`, `644 passed (644)` (`97.56%` statement coverage).
- `openspec validate --all --strict --no-interactive`, `node --import tsx scripts/check-openapi.ts`, and `node scripts/check-agent-skills.mjs` — `24 passed, 0 failed`.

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
