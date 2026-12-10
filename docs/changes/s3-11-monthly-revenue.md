---
change_id: s3-11-monthly-revenue
date: 2026-12-09
status: in-progress
owners: [Gabriel Stamford]
tags: [dashboard, revenue, receivables, orders]
related_adrs: [ADR-0004, ADR-0006, ADR-0007, ADR-0008]
openspec_change: openspec/changes/s3-11-monthly-revenue/
---

# Monthly commercial revenue endpoints

## Objective

Provide the F15 dashboard with calendar-month revenue and its seller and category breakdowns for managers and finance users.

## Change made

- Added a monthly revenue series and a month-detail endpoint (including same-month previous-year revenue `previousYearTotalCents` and year-over-year percentage delta `changePct` when prior-year data exists in the series). Both share the RN-17 receivable rules with weekly revenue.
- Added category aggregation from invoiced historical order lines before the cutoff and stored portal order lines confirmed by the ERP from the cutoff onward. The response identifies the source and its coverage.
- Published both operations and their authenticated responses in OpenAPI.

## Resulting behavior

- The series starts in January 2025 and includes every month through the current Recife month, with zero for months without billed revenue.
- Seller amounts use the same portfolios and fallbacks as weekly revenue and add up to the monthly issued-title total.
- Category amounts reflect stored order items. Partial coverage identifies missing linked orders or categories, and unavailable coverage identifies a month without eligible lines.
- Managers and finance users can read both routes. Missing sessions receive `401`, other roles receive `403`, and invalid or out-of-range month keys receive `400`.

## Impact

The endpoints are additive and read from existing portal tables. Database migrations and ERP synchronization are outside the change. Category amounts and issued-title revenue have different sources, so their totals can differ.

## Validations executed

- `pnpm format:check --end-of-line auto` reported `All matched files use Prettier code style!`. The default checkout check reported Windows line-ending differences.
- `pnpm verify` passed type checking, lint, 1,303 tests in 69 files, 3 architecture tests, 37 strict OpenSpec items, the OpenAPI comparison, and workflow consistency checks.
- `pnpm test:coverage` passed all 1,303 tests with 97.91% statement coverage, 95.6% branch coverage, and 97.84% line coverage. `pnpm build` exited successfully.
- `vitest run --config vitest.integration.config.ts src/modules/dashboard/monthly-revenue.integration.test.ts` passed `4 passed (4)` isolated PostgreSQL Testcontainers tests (ERP precedence across September/October, seller totals, historical/portal category breakdowns, coverage detection, and multi-title orders).
- A separate read-only local PostgreSQL transaction compared the series, month detail, and seller totals with independent SQL sums by calendar month and clipped week. Independent SQL also matched the order-item category amounts.

| Month   | Issued-title total |     Seller total | Category coverage |
| ------- | -----------------: | ---------------: | ----------------- |
| 2026-09 |   BRL 2,212,542.06 | BRL 2,212,542.06 | Partial           |
| 2026-10 |   BRL 1,414,501.01 | BRL 1,414,501.01 | Unavailable       |

The week starting 2026-09-28 independently reconciled to BRL 435,148.64. Its September slice contributed BRL 297,467.87 and its October slice contributed BRL 137,680.77.

## Related artifacts

- [Proposal](../../openspec/changes/s3-11-monthly-revenue/proposal.md), [design](../../openspec/changes/s3-11-monthly-revenue/design.md), and [tasks](../../openspec/changes/s3-11-monthly-revenue/tasks.md)
- [Monthly revenue specification](../../openspec/changes/s3-11-monthly-revenue/specs/monthly-revenue/spec.md)
- [Weekly revenue](s2-07-revenue-dashboard.md)

## Usage

Authenticated `MANAGER` and `FINANCE` clients can request `GET /api/v1/dashboard/monthly-revenue` for the series and `GET /api/v1/dashboard/monthly-revenue/2026-10` for an October breakdown.

## Implementation notes

The local PostgreSQL check used existing data in a read-only transaction, and the isolated fixture suite also passed in PostgreSQL Testcontainers. ADR evaluation is not applicable because the additive routes reuse the existing authorization, data model, and RN-17 boundary.
