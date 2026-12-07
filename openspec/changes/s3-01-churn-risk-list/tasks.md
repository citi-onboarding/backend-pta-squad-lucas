## 1. SDD

- [x] 1.1 Create `proposal.md`, `specs/churn-risk/spec.md`, `design.md`, and `tasks.md` for `s3-01-churn-risk-list`
- [x] 1.2 Run `openspec validate s3-01-churn-risk-list --strict` to verify specification completeness before writing code

## 2. Red

- [x] 2.1 Write HTTP and OpenAPI contract tests in `src/app/create-app-churn-risk.test.ts` and a customer-card service test in `src/modules/customers/customers.service.test.ts`. Red: 8 failures on assertions for missing routes and risk data, with 5 baseline tests passing.
- [x] 2.2 Write HTTP tests backed by PostgreSQL in `src/app/create-app-churn-risk.integration.test.ts` for ranked risks, independent and combined filters, seller scope, latest purchase, RN-17 revenue, cards with and without calculated risk, and contact registration and undo across weekly calculations.
- [x] 2.3 Capture PostgreSQL Red with Testcontainers. The run reached all four assertions: the three new scenarios failed on HTTP 404 and the uncalculated customer card passed.

## 3. Green

- [x] 3.1 Add `ChurnContact` to `prisma/schema.prisma`, create additive migration `prisma/migrations/20261206210000_s3_01_churn_contacts/migration.sql`, and regenerate Prisma client
- [x] 3.2 Implement `src/modules/churn-risk/` (`churn-risk.repository.ts`, `churn-risk.service.ts`, `churn-risk.schemas.ts`, `churn-risk.openapi.ts`, `churn-risk.router.ts`) and wire `/api/v1/churn-risk` in `src/app/create-app.ts`
- [x] 3.3 Populate `CustomerCard.risk` in `src/modules/customers/` and regenerate `openapi.json` from both modules' schemas. Green: 17 focused tests and 728 tests in the complete non-container Vitest run passed.
- [ ] 3.4 Confirm Green with the official Testcontainers integration suite. All 4 scenarios passed against an isolated PGlite database loaded with the repository migrations. The container run is still pending because the execution environment cannot reach Docker.

## 4. Refactor

- [ ] 4.1 Refine helper cohesion, naming, and deterministic sorting in `src/modules/churn-risk/` and `src/modules/customers/` without changing behavior, keeping all tests green

## 5. Consolidation

- [ ] 5.1 Execute `pnpm format:check`, `pnpm verify`, `pnpm test:integration`, `pnpm test:coverage`, `pnpm build`, and `openspec validate --strict`
- [ ] 5.2 Create `docs/changes/s3-01-churn-risk-list.md` from `docs/templates/change.md`, update `docs/changes/README.md`, and complete code review and PR preparation

## 6. Prototype risk detail

- [x] 6.1 Reproduce the missing endpoint and contract before implementing the risk detail. Red: 2 HTTP/OpenAPI assertions failed as expected and 6 existing checks passed. The new PostgreSQL scenario was added, but the local runner could not start Testcontainers.
- [ ] 6.2 Add scoped purchase and portal order detail, regenerate OpenAPI, and verify access with PostgreSQL.
