## 1. SDD

- [x] 1.1 Record the monthly revenue contract, category sources and coverage rules, and deferred features.
- [x] 1.2 Validate the change with strict OpenSpec checks.

## 2. Red

- [x] 2.1 Write dashboard tests for the continuous series, the Recife calendar boundary, RN-17 across September and October, and seller reconciliation.
- [x] 2.2 Write PostgreSQL tests for eligible order items, product categories, missing coverage, and orders billed in multiple titles.
- [x] 2.3 Write route and OpenAPI tests for access control, month validation, and both response contracts.
- [x] 2.4 Run the focused unit and HTTP suites and capture assertion failures attributable to the missing feature.
- [x] 2.5 Verify the PostgreSQL assertions with Testcontainers (`src/modules/dashboard/monthly-revenue.integration.test.ts`: 4/4 passed).

## 3. Green

- [x] 3.1 Add the monthly aggregation and detail reads to the dashboard, sharing weekly title and seller rules.
- [x] 3.2 Add guarded routes and update the generated OpenAPI document.
- [x] 3.3 Rerun the available Red checks and record the passing results (including all 4 PostgreSQL Testcontainers assertions under 2.5).

## 4. Refactor

- [x] 4.1 Review query bounds, reuse of weekly behavior, and category coverage while keeping the tests green.

## 5. Consolidation

- [x] 5.1 Run format, typecheck, lint, unit, coverage, build, OpenAPI, strict OpenSpec, and PostgreSQL integration checks.
- [x] 5.2 Record the change summary and reconcile one month with the issued-title amounts for the portions of weeks that intersect it.

## Red evidence

- `pnpm exec vitest run --maxWorkers=1 src/app/create-app-dashboard.test.ts src/modules/dashboard/dashboard.service.test.ts src/modules/dashboard/dashboard.openapi.test.ts` reported `13 failed | 18 passed (31)`. The monthly routes returned `404`, and the monthly service operation and OpenAPI paths were absent.
- `pnpm exec vitest run --config vitest.integration.config.ts src/modules/dashboard/monthly-revenue.integration.test.ts` reported `4 skipped` after `Could not find a working container runtime strategy`. No PostgreSQL assertion was executed.

## Green evidence

- `pnpm exec vitest run --maxWorkers=1 src/app/create-app-dashboard.test.ts src/modules/dashboard/dashboard.service.test.ts src/modules/dashboard/dashboard.openapi.test.ts src/modules/dashboard/dashboard.router.test.ts src/modules/dashboard/issued-receivables.test.ts` reported `5 passed` files and `44 passed` tests. This included a service test for partial category coverage with two titles for one order.
- `pnpm typecheck` and `pnpm openapi:check` succeeded. The Docker API still denied access when checked again.

## Refactor evidence

- `pnpm verify` reported 1,303 passing tests in 69 files, 3 passing architecture tests, 37 valid OpenSpec items, and a matching generated OpenAPI document.
- `pnpm test:coverage` reported 1,303 passing tests and 97.91% statement coverage. `pnpm build` exited successfully.
- A read-only local PostgreSQL reconciliation matched September and October 2026 against independent SQL for the monthly totals, seller sums, and category amounts. The September and October portions of the cutoff week matched the weekly service total.
- `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts src/modules/dashboard/monthly-revenue.integration.test.ts` passed all `4 passed (4)` isolated PostgreSQL Testcontainers assertions (ERP precedence across September/October, seller reconciliation, historical and portal category breakdowns, missing coverage, and multi-title orders).
