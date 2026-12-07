## 1. SDD — Specification and Planning

- [x] 1.1 Resolve task ambiguities (`PD-1` full monthly grid with nullable pre-first-order recency/label, `PD-2` rolling 90-day inactivity gap within the forward 90-day window, and `PD-3` historical + ERP event unification).
- [x] 1.2 Create OpenSpec planning artifacts (`proposal.md`, `specs/churn-feature-computation/spec.md`, `design.md`, and `tasks.md`) for `s1-08-churn-features` and validate with `openspec validate --strict`.

## 2. Red — Failing Automated Tests

- [x] 2.1 Write failing Python unit tests in `data/tests/test_churn_features.py` covering the full monthly panel (`2025-01`..cutoff), rolling 3-month and prior 3-month order/revenue windows, point-in-time `daysSinceLastOrder` and `overdueReceivables` without future data leakage, `null` recency and label before first purchase, `null` label when fewer than 90 days remain before cutoff, rolling 90-day churn target transitions, exclusion of `CANCELLED`/`REVERSED` records, October 2026 receivable deduplication with ERP precedence, and double-run idempotency; run `pytest` and record Red evidence.
- [x] 2.2 Write a failing database integration test verifying the `ChurnFeature` Prisma model and unique `(customerCode, month)` constraint; run the narrowest integration test and record Red evidence.

## 3. Green — Minimal Implementation

- [x] 3.1 Add the `ChurnFeature` model (`@@map("churn_features")`, `@@unique([customerCode, month])`) to `prisma/schema.prisma`, generate the additive migration (`pnpm db:migrate`), regenerate the Prisma client, and confirm the database integration test passes.
- [x] 3.2 Implement `data/pipeline/churn_features.py` (event unification, leak-free monthly panel computation, 90-day forward churn labeling, `InMemoryChurnFeatureStore`, `PostgresChurnFeatureStore` with `ON CONFLICT (customer_code, month) DO UPDATE`, and CLI `--dry-run` / `--database-url`) until all tests in `data/tests/test_churn_features.py` pass; record Green evidence.

## 4. Refactor

- [x] 4.1 Refine `data/pipeline/churn_features.py` for readability, strict type annotations, and separation between pure feature calculation and database persistence while keeping all Python and TypeScript tests green; record Refactor evidence.

## 5. Consolidation and Verification

- [x] 5.1 Run full verification gates (`python -m pytest data/tests/ -v`, `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, `pnpm verify`, `pnpm test:integration`, `openspec validate --all --strict --no-interactive`, and `pnpm build`).
- [x] 5.2 Create `docs/changes/s1-08-churn-features.md` from `docs/templates/change.md` (recording that no new ADR is needed because `ADR-0001` and `ADR-0006` already govern the architecture).
- [x] 5.3 Run `citi-review-change` and `citi-prepare-pr` (including the sample table screenshot and total churned customer count for the `01/12` ML workshop).

## 6. Review fixes (pull request #14 review, 2026-11-29)

- [x] 6.1 Merge `develop`, rename the migration to `20261129120000_s1_08_churn_features` so it runs after the s1-04 migrations, regenerate the Prisma client, point the change at ADR-0006, and run `data/tests/test_churn_features.py` in the CI data pipeline job.
- [x] 6.2 Update the spec and design (D5): customers already lost at month-end get an empty churn label.
- [x] 6.3 Red: add a test with a customer who stops buying and confirm it fails on its assertion.
  - `pytest data/tests/test_churn_features.py` -> `1 failed, 10 passed`: `assert True is None` for `2025-05` with `days_since_last_order=91`.
- [x] 6.4 Green: implement the minimal change in `data/pipeline/churn_features.py` until the Python suite passes.
  - Confirmed by Lucas before Green. `pytest data/tests` -> `132 passed`, without changing the tests.
- [x] 6.5 Refactor or dispense, rerun the suites, and update `docs/changes/s1-08-churn-features.md`.
  - Refactor dispensed by Lucas: the change is one named condition. Suites rerun and summary updated.
