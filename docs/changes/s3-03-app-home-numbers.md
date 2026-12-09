---
change_id: s3-03-app-home-numbers
date: 2026-12-08
status: in-progress
owners: [Gabriel Stamford]
tags: [dashboard, mobile, rbac, rn-14, rn-17]
related_adrs: [ADR-0001, ADR-0004, ADR-0006, ADR-0007]
openspec_change: openspec/changes/s3-03-app-home-numbers/
---

# Manager home summary endpoint (`GET /api/v1/dashboard/summary`)

## Objective

Expose a single manager-only backend endpoint (`GET /api/v1/dashboard/summary`) that returns weekly commercial revenue with previous-week comparison and seller breakdown, overdue customer exposure, and churn-risk band counts for the DistriLux manager mobile app (`F16`) without calling the external ERP (`RN-14`).

## Change made

- Added `dashboardSummaryResponseSchema` (plus nested `revenue`, `overdue`, and `churnRisk` strict Zod schemas) in `src/modules/dashboard/dashboard.schemas.ts`.
- Registered `DashboardSummaryResponse` and `GET /api/v1/dashboard/summary` in `src/modules/dashboard/dashboard.openapi.ts` and regenerated `openapi.json`.
- Extended `PrismaDashboardRepository` (`src/modules/dashboard/dashboard.repository.ts`) with `listUnpaidReceivables()` and `countChurnRiskByBand()`, keeping `dashboard` isolated from other modules (`AGENTS.md`).
- Added `getSummary()` in `src/modules/dashboard/dashboard.service.ts`, reusing `getWeeklyRevenue({})` (`RN-17`), summarizing distinct overdue customers and overdue cents against the `America/Recife` calendar day (`ADR-0007`), and aggregating `HIGH`/`MEDIUM` counts from `churn_risks`.
- Split route guards in `src/modules/dashboard/dashboard.router.ts` and `src/app/create-app.ts`: `GET /api/v1/dashboard/weekly-revenue` keeps `accessGuard` (`MANAGER`, `FINANCE`) while `GET /api/v1/dashboard/summary` requires `managerGuard` (`MANAGER` only).

## Resulting behavior

- Unauthenticated requests to `GET /api/v1/dashboard/summary` receive `401` Problem Details.
- Authenticated `FINANCE`, `SELLER`, and `ADMIN` requests receive `403` Problem Details.
- Authenticated `MANAGER` requests receive `200` with:
  - `revenue`: `weekStart`, `weekEnd`, `totalCents`, `previousWeekCents`, `changePct` (`null` when `previousWeekCents === 0`), and `bySeller`.
  - `overdue`: `customerCount` (distinct customers with unpaid receivables strictly before today in `America/Recife`) and `totalOverdueCents`.
  - `churnRisk`: `highCount` and `mediumCount` from `churn_risks`, counting only risks of portal customers (the same `JOIN customers` scope as the churn-risk list), so the app home and the list agree.

## Impact

- **API:** Additive read-only endpoint `GET /api/v1/dashboard/summary`; `GET /api/v1/dashboard/weekly-revenue` is unchanged.
- **Database:** No schema changes or migrations.
- **Security:** Enforces strict `MANAGER`-only RBAC on `/summary` and never calls the ERP (`RN-14`).

## Validations executed

- `vitest run --exclude '**/*.integration.test.ts'`: 60/60 files, 735/735 tests passed.
- `vitest run --config vitest.integration.config.ts src/modules/dashboard/dashboard.integration.test.ts` (PostgreSQL Testcontainers): 2/2 tests passed.
- `vitest run tests/architecture`: 3/3 passed.
- `tsc --noEmit` & `tsc -p tsconfig.build.json`: passed.
- `eslint` on touched dashboard/app files: 0 errors, 0 warnings.
- `node --import tsx scripts/check-openapi.ts`: passed.
- `openspec validate --all --strict --no-interactive`: 29/29 valid.
- `node scripts/check-agent-skills.mjs`: passed.

## Related artifacts

- Proposal: [proposal.md](../../openspec/changes/s3-03-app-home-numbers/proposal.md)
- Specification: [spec.md](../../openspec/changes/s3-03-app-home-numbers/specs/dashboard-summary/spec.md)
- Design: [design.md](../../openspec/changes/s3-03-app-home-numbers/design.md)
- Tasks: [tasks.md](../../openspec/changes/s3-03-app-home-numbers/tasks.md)

## Usage

Send an authenticated manager request:

```http
GET /api/v1/dashboard/summary HTTP/1.1
Authorization: Bearer <manager-session-token>
```

## Implementation notes

No ADR was required because this is an additive read-only endpoint inside an existing module with no schema changes or cross-cutting architectural impact.
