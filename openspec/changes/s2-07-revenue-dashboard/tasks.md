## 1. SDD

- [x] 1.1 Create `proposal.md`, `specs/weekly-revenue/spec.md`, `design.md`, and `tasks.md` for `s2-07-revenue-dashboard`
- [x] 1.2 Run `openspec validate s2-07-revenue-dashboard --strict` to verify specification completeness before writing code

## 2. Red

- [x] 2.1 Write failing unit tests in `src/modules/dashboard/issued-receivables.test.ts` covering September-only (excluding `REVERSED`), October-only (ERP only), week crossing `2026-10-01`, ERP precedence on duplicate `erpId`/`titleId` (same week and cross-week), and `customerCode` → `Customer` resolution
- [x] 2.2 Write failing service, router, and OpenAPI unit tests (`dashboard.service.test.ts`, `dashboard.router.test.ts`, `dashboard.openapi.test.ts`) covering Monday–Sunday week bounds, `America/Recife` default week, `previousWeekCents === 0` (`changePct: null`), seller/state aggregations, `400`/`401`/`403` Problem Details, and OpenAPI schema registration
- [x] 2.3 Write failing PostgreSQL integration tests (`dashboard.integration.test.ts` and app role-access check) verifying real `receivables` + `historical_receivables` queries across `2026-10-01` and `MANAGER`/`FINANCE` vs `SELLER`/`ADMIN` authorization, and confirm tests fail (Red)

## 3. Green

- [x] 3.1 Implement `src/modules/dashboard/issued-receivables.ts` and `src/modules/dashboard/dashboard.repository.ts` (`PrismaDashboardRepository`)
- [x] 3.2 Implement `src/modules/dashboard/dashboard.service.ts` (including isolated Monday–Sunday week helper, previous-week comparison, and seller/state breakdowns)
- [x] 3.3 Implement `src/modules/dashboard/dashboard.schemas.ts`, `src/modules/dashboard/dashboard.openapi.ts`, and `src/modules/dashboard/dashboard.router.ts`, wire `/api/v1/dashboard` in `src/app/create-app.ts` with `requireRole("MANAGER", "FINANCE")`, regenerate `openapi.json`, and confirm all tests pass (Green)

## 4. Refactor

- [x] 4.1 Refine naming, helper cohesion, and deterministic sorting across `src/modules/dashboard/` without changing behavior, keeping all tests green

## 5. Consolidation

- [ ] 5.1 Collect passing results for all applicable backend gates; see the [change summary](../../../docs/changes/s2-07-revenue-dashboard.md) for the latest results
- [x] 5.2 Update the change summary and its documentation index
- [ ] 5.3 Confirm the focused Red failure details, Refactor results, and original phase approvals for the PR
- [x] 5.4 Reconcile weekly totals with the local database and measure backend service latency with the complete historical load
- [ ] 5.5 Measure dashboard page-loading time and verify automatic refresh after web integration
- [ ] 5.6 Complete the final review and PR evidence checklist before requesting archive approval
