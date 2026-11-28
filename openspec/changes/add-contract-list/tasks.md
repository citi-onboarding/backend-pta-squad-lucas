## 1. SDD

- [x] 1.1 Pending decisions of `design.md` (seed customers, `file` path) confirmed by the task owner
- [x] 1.2 Re-read `proposal.md`, `specs/contract-list/spec.md` and `design.md`; resolve any gap in the specification before coding
- [x] 1.3 Run `openspec validate add-contract-list --strict`

## 2. Red

- [x] 2.1 Developer writes the use case tests with an in-memory repository and a fixed clock (2026-11-22): deadline on every row, status kinds, `daysUntilDeadline`, ordering and tie-break, Recife day boundary, empty list
- [x] 2.2 Developer writes the router and OpenAPI tests: response validation, 200 shape, 500 on a broken response, `GET /api/v1/contracts` in the generated document
- [x] 2.3 Developer writes the integration tests (`pnpm test:integration`): repository against the test database, and the seed (six contracts, cents, idempotent, existing customer preserved)
- [x] 2.4 Add signature-only placeholders so the tests compile and fail on behavior
- [x] 2.5 Run the narrowest tests and confirm every new test fails for the right reason
- [ ] 2.6 Obtain explicit confirmation before Green

## 3. Green

- [x] 3.1 Implement schemas, repository, use case, router and OpenAPI registration in `src/modules/contracts/`
- [x] 3.2 Wire the module and an injectable clock in `src/app/create-app.ts`
- [x] 3.3 Implement the idempotent seed in `prisma/seed.ts` for the six contracts and their customers
- [x] 3.4 Run `pnpm openapi:generate` and rerun the tests until they pass
- [ ] 3.5 Obtain explicit confirmation before Refactor

## 4. Refactor

- [x] 4.1 Improve naming and structure without changing behavior (the seed data table, the date conversion helpers)
- [x] 4.2 Rerun the tests and confirm they stay green

## 5. Manager-only access (BLOCKED until F01 is merged or this branch is rebased on `S1-04-auth-roles`)

- [ ] 5.1 Rebase on the F01 work and resolve conflicts in `src/app/create-app.ts`, `openapi.json` and `pnpm-lock.yaml` (regenerate, do not hand-merge); do not start the remaining tasks of this group before it is done
- [ ] 5.2 Developer writes failing tests: 401 without a session, 403 for `SELLER`, `FINANCE` and `ADMIN`, 200 for `MANAGER`; confirm they fail, then obtain explicit confirmation before Green
- [ ] 5.3 Apply the F01 session and `MANAGER` role guard to the route; add 401 and 403 to the OpenAPI registration and regenerate `openapi.json`
- [ ] 5.4 Rerun the tests and confirm they pass; refactor if needed with the tests green

## 6. Consolidation

- [ ] 6.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration` and `pnpm build`, and `openspec validate add-contract-list --strict`
- [ ] 6.2 Write `docs/changes/add-contract-list.md` from `docs/templates/change.md`
- [ ] 6.3 Evaluate whether an ADR is needed (time-zone convention) and record the result
