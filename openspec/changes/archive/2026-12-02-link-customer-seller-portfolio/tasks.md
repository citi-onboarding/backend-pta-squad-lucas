## 1. SDD

- [ ] 1.1 Review the exact-match rule, registration behavior, initial reconciliation and sync transaction with the task owner. Share the affected sync behavior with Benjamim and the integration dependency with Lucas.
- [x] 1.2 Apply review feedback and run `openspec validate link-customer-seller-portfolio --strict`.

## 2. Red

- [x] 2.1 Write PostgreSQL tests for exact matching, missing and blank names, non-seller accounts, and registering a seller after customers have been imported. Check the existing invitation response and rollback on registration failure.
- [x] 2.2 Write tests for an unchanged ERP sync that fills links, repeated sync without changes, transfers to registered and unregistered sellers, and failed syncs preserving the previous links. Assert the existing ERP records-changed count.
- [x] 2.3 Write PostgreSQL concurrency tests that overlap sync writes with seller registration in both orders. Run the narrowest new tests first and record the failures.
- [x] 2.4 Obtain confirmation for Green.

Red evidence (2026-12-02):

```sh
./node_modules/.bin/vitest run --config vitest.integration.config.ts \
  src/app/create-app-customer-portfolio.integration.test.ts \
  src/app/create-app-customer-portfolio-concurrency.integration.test.ts \
  src/modules/erp-sync/erp-sync-portfolio.integration.test.ts
```

```text
Test Files  3 failed (3)
     Tests  7 failed | 2 passed (9)
```

The seven failures were on assertions for missing or stale links, rollback after a link write is rejected, and the final portfolio after overlapping registration and sync. The duplicate-email and failed ERP read regressions passed. TypeScript, ESLint and Prettier checks passed.

## 3. Green

- [x] 3.1 Implement the shared database reconciliation and transaction lock, and make seller registration and its links commit together.
- [x] 3.2 Apply the reconciler after validated ERP changes, including an empty change set, in the existing write transaction.
- [x] 3.3 Run the Red tests and check registration and sync API compatibility. Verify that the concurrency coverage detects a missing lock and report the results.
- [x] 3.4 Obtain the decision on Refactor before consolidation.

Green evidence (2026-12-02):

```sh
./node_modules/.bin/vitest run --config vitest.integration.config.ts \
  src/app/create-app-customer-portfolio.integration.test.ts \
  src/app/create-app-customer-portfolio-concurrency.integration.test.ts \
  src/modules/erp-sync/erp-sync-portfolio.integration.test.ts
```

```text
Test Files  3 passed (3)
     Tests  9 passed (9)
```

The executor moved the test barrier to just before commit. Replacing the advisory lock call with a no-op in the test run made both concurrency tests fail because the newly synchronized customer remained unassigned. The executor restored the lock. The coordinator repeated the three files and confirmed 9 passing tests, plus 53 ERP sync service tests and the TypeScript, ESLint and Prettier checks. The executor also reported 88 passing related integration tests.

## 4. Refactor

- [x] 4.1 Refactor waived with the task owner's approval. The matching rule stays in the shared database module, and the two write paths use the same transaction lock.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, `pnpm test:integration` and strict OpenSpec validation.
- [x] 5.2 Verify that a representative first sync fills links for previously imported customers and that repeated runs leave them intact. Write the change summary and the shared portfolio authorization ADR.

Consolidation attempt (2026-12-02):

- `pnpm format:check`: `All matched files use Prettier code style!`
- `pnpm verify`: 347 unit tests and 3 architecture tests passed. Strict OpenSpec validation reported `Totals: 20 passed, 0 failed (20 items)`. TypeScript, ESLint, OpenAPI and skill checks exited successfully.
- `pnpm build`: `pnpm typecheck && tsc -p tsconfig.build.json` exited successfully.
- `pnpm test:coverage`: 347 tests passed. The gate exited with `ERROR: Coverage for functions (89.36%) does not meet global threshold (90%)`. The integration suite exercises the portfolio functions and this coverage command excludes integration tests.

Final consolidation (2026-12-02):

- Three unit tests exercise the lock request and global and exact-name reconciliation parameters.
- `pnpm run format:check` reported `All matched files use Prettier code style!`. `pnpm run verify` ran 350 unit tests, 3 architecture tests and strict validation of 20 OpenSpec items successfully. Typecheck, ESLint, OpenAPI and skill checks exited successfully.
- `pnpm run build` exited successfully. `pnpm run test:coverage` reported 93.61% function coverage (44/47).
- `pnpm run test:integration` reported `Test Files  22 passed (22)` and `Tests  207 passed (207)`, including the first sync and the repeat sync against the fake ERP and ephemeral PostgreSQL.
- `pnpm exec openspec validate link-customer-seller-portfolio --strict` reported `Change 'link-customer-seller-portfolio' is valid`.
- [Change summary](../../../../docs/changes/link-customer-seller-portfolio.md) and [ADR-0008](../../../../docs/adr/0008-customer-portfolio-authorization.md).
