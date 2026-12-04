## 1. SDD — Specification and Planning

- [x] 1.1 Benchmark `LogisticRegression`, `MLPClassifier`, and `XGBClassifier` (Base vs. `FE_1: rev_change_ratio`) against the `days_since_last_order > 60` baseline in `data/notebooks/validacao.ipynb` using expanding-window temporal cross-validation (`<= 2026-03`) and unseen out-of-time evaluation (`2026-04 .. 2026-06`).
- [x] 1.2 Create OpenSpec planning artifacts (`proposal.md`, `specs/churn-risk-prediction/spec.md`, `design.md`, and `tasks.md`) for `s2-05-churn-model`, record `docs/adr/0014-churn-risk-model.md`, and validate with `openspec validate s2-05-churn-model --strict`.

## 2. Red — Failing Automated Tests

- [x] 2.1 Write failing Python automated tests in `data/tests/test_churn_model.py` covering strict chronological split (`<= 2026-03` vs. `> 2026-03`) without date shuffling, exclusion of pre-first-order and already-lost (`days_since_last_order >= 90`) rows, out-of-time 30-day advance churn recall vs. the `> 60 days` heuristic, Strategy B (`HIGH` / `MEDIUM` / `LOW`) risk-band calibration (`t_high = t_KS*`, `t_medium` at `>= 90%` CV recall) strictly from Temporal CV, plain-Portuguese `mainReason` generation across distinct behavioral drivers (`RN-20`), pruning of newly inactive (`>= 90 days`) customers, and double-run idempotency updating `calculatedAt` without duplicating rows; run `pytest` and confirm Red failure.
- [x] 2.2 Write a failing database integration test verifying the `ChurnRisk` Prisma model (`churn_risks`), `ChurnRiskBand` enum, and unique `customerCode` constraint; run `pnpm test:integration` on the target test file and confirm Red failure.

## 3. Green — Minimal Implementation

- [x] 3.1 Add `ChurnRiskBand` and `ChurnRisk` (`@@map("churn_risks")`, `@unique` on `customerCode`) to `prisma/schema.prisma`, generate the additive Prisma migration, regenerate the Prisma client (`pnpm db:generate`), and confirm the database integration test passes.
- [x] 3.2 Add `scikit-learn` and `scipy` to `data/requirements.txt`, implement `data/pipeline/churn_model.py` (`rev_change_ratio` feature engineering, leak-free temporal training and baseline validation, active-customer scoring, `HIGH` / `MEDIUM` / `LOW` band assignment, plain-Portuguese `mainReason` builder, `InMemoryChurnRiskStore`, `PostgresChurnRiskStore` with `UPSERT` and inactive pruning, and CLI `--dry-run` / `--database-url`), and confirm all tests in `data/tests/test_churn_model.py` pass.
- [x] 3.3 Register `data/tests/test_churn_model.py` in `.github/workflows/ci.yml` (`data-pipeline` job) and create the scheduled weekly workflow `.github/workflows/churn-risk-weekly.yml` (`cron: "0 6 * * 1"` plus `workflow_dispatch`).

## 4. Refactor

- [x] 4.1 Refine `data/pipeline/churn_model.py` for strict type annotations, clean separation between pure ML/explanation functions and database I/O, and concise structured CLI summary output (including 5 sample `HIGH`-risk customers with their Portuguese `mainReason` verified against history), keeping all Python and TypeScript tests green.

## 5. Consolidation and Verification

- [x] 5.1 Run all verification gates (`python -m pytest data/tests/ -v`, `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `openspec validate --all --strict --no-interactive`, and `pnpm build`).
- [x] 5.2 Finalize `docs/adr/0014-churn-risk-model.md` with real PostgreSQL validation numbers, create `docs/changes/s2-05-churn-model.md` from `docs/templates/change.md`, and update `docs/changes/README.md` and `docs/adr/README.md`.
- [x] 5.3 Run `citi-review-change` and `citi-prepare-pr` with the validation comparison table (`Baseline > 60 days` vs. `Churn Model`).

## 6. Review fixes (PR #24)

- [x] 6.1 Merge `develop`, regenerate the Prisma client, renumber the ADR to `0014`, and move the migration to `20261204120000_s2_05_churn_risk`, after the `20261203180000_s2_03_unread_documents` migration of `develop`.
- [x] 6.2 Red: write `data/tests/test_churn_model_postgres.py` (ephemeral PostgreSQL with the Prisma migrations) for the stored rows of two consecutive recalculations, including the removal of a customer that is no longer active and the `calculatedAt` stored in UTC when the database time zone is `America/Recife`; and write a test that the weekly workflow does not end successfully without a database connection. Run them and record the result.
- [x] 6.3 Green: store `calculatedAt` as UTC whatever the database session time zone, and remove the step in `.github/workflows/churn-risk-weekly.yml` that skips the recalculation with success when `DATABASE_URL` is missing, so the CLI error fails the run.
- [x] 6.4 Refactor with the tests green, then run `pytest data/tests`, `pnpm verify`, `pnpm test:integration`, and `openspec validate s2-05-churn-model --strict`, and update `docs/changes/s2-05-churn-model.md` and the ADR.
