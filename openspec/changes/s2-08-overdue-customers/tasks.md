## 1. SDD — Specification and Planning

- [x] 1.1 Create OpenSpec artifacts (`proposal.md`, `specs/overdue-customers/spec.md`, `design.md`, and `tasks.md`) for `s2-08-overdue-customers` and validate with `openspec validate --strict`.

## 2. Red — Failing Automated Tests

- [x] 2.1 Write failing unit tests in `src/modules/overdue-customers/overdue-customers.service.test.ts` covering the 3-customer scenario (no overdue titles, 1 overdue title, 2 overdue titles), descending `maxDaysLate` ordering, exclusion of paid and future-due titles, per-customer receivable detail ordering, and `sellerId` filtering; run Vitest and record Red evidence.
- [x] 2.2 Write failing router, OpenAPI, and database integration tests (`overdue-customers.router.test.ts`, `overdue-customers.openapi.test.ts`, and `overdue-customers.integration.test.ts`) covering `401` unauthenticated, `403` for `SELLER`/`ADMIN`, `200` for `MANAGER`/`FINANCE`, `400` for blank `sellerId`, and real PostgreSQL query behavior; run tests and record Red evidence.

## 3. Green — Minimal Implementation

- [x] 3.1 Implement `overdue-customers.schemas.ts`, `overdue-customers.service.ts`, `overdue-customers.repository.ts`, `overdue-customers.openapi.ts`, and `overdue-customers.router.ts`, wire `/api/v1/overdue-customers` in `src/app/create-app.ts` with `requireRole("MANAGER", "FINANCE")`, regenerate `openapi.json` (`pnpm openapi:generate`), and confirm all unit, router, OpenAPI, and integration tests pass; record Green evidence.

## 4. Refactor

- [x] 4.1 Refine date helpers, sorting tie-breakers, and schema descriptions in `src/modules/overdue-customers/` for readability and strict module isolation while keeping all tests green; record Refactor evidence.

## 5. Consolidation and Verification

- [x] 5.1 Run full backend verification gates (`pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `openspec validate --all --strict --no-interactive`, and `pnpm build`).
- [x] 5.2 Create `docs/changes/s2-08-overdue-customers.md` from `docs/templates/change.md`, update `docs/changes/README.md`, and prepare PR evidence.
