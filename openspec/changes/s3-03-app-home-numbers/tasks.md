# Tasks: s3-03-app-home-numbers

## Phase 1: SDD

- [x] 1.1 Create OpenSpec change `s3-03-app-home-numbers` with `proposal.md`, `specs/dashboard-summary/spec.md`, `design.md`, and `tasks.md`.
- [x] 1.2 Validate the OpenSpec change with `openspec validate s3-03-app-home-numbers --strict`.

## Phase 2: Red (Failing Tests)

- [x] 2.1 Write failing unit tests in `src/modules/dashboard/dashboard.service.test.ts` covering `getSummary()` (current-week revenue + comparison + `bySeller`, zero previous-week baseline, overdue distinct customer count & cents with `America/Recife` cutoff, and `HIGH`/`MEDIUM` churn-risk counts).
- [x] 2.2 Write failing router and app-level RBAC tests in `src/modules/dashboard/dashboard.router.test.ts` and `src/app/create-app-dashboard.test.ts` verifying `MANAGER` `200`, `FINANCE`/`SELLER`/`ADMIN` `403`, and unauthenticated `401` on `GET /api/v1/dashboard/summary`.
- [x] 2.3 Write failing OpenAPI contract assertion in `src/modules/dashboard/dashboard.openapi.test.ts` and PostgreSQL Testcontainers integration test in `src/modules/dashboard/dashboard.integration.test.ts`.
- [x] 2.4 Run the targeted Vitest suites to confirm the new tests fail for the expected missing-implementation reasons.

## Phase 3: Green (Minimal Implementation)

- [x] 3.1 Add `dashboardSummaryResponseSchema` in `src/modules/dashboard/dashboard.schemas.ts` and register `/api/v1/dashboard/summary` in `src/modules/dashboard/dashboard.openapi.ts`.
- [x] 3.2 Extend `DashboardRepository` / `PrismaDashboardRepository` (`src/modules/dashboard/dashboard.repository.ts`) with unpaid receivable and churn-risk band count queries.
- [x] 3.3 Implement `getSummary()` in `src/modules/dashboard/dashboard.service.ts`.
- [x] 3.4 Wire `GET /summary` with `managerGuard` in `src/modules/dashboard/dashboard.router.ts` and pass `managerGuard: requireRole("MANAGER")` in `src/app/create-app.ts`.
- [x] 3.5 Regenerate `openapi.json` and run unit, router, app, OpenAPI, and integration tests until all pass.

## Phase 4: Refactor

- [x] 4.1 Review service, repository, and schema code for clarity, duplication, and strict TypeScript/ESLint compliance while keeping all tests green.

## Phase 5: Consolidation & Verification

- [x] 5.1 Run full verification: `typecheck`, `lint`, `test`, `test:integration`, `test:architecture`, `build`, `openapi:check`, `skills:check`, and `openspec validate --all --strict`.
- [x] 5.2 Create `docs/changes/s3-03-app-home-numbers.md` and update `docs/changes/README.md`.
