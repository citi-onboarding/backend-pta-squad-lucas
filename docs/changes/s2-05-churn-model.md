---
change_id: s2-05-churn-model
date: 2026-12-03
status: in-progress
owners: [Gabriel]
tags: [data-pipeline, ml, churn, prisma, python, sprint-2]
related_adrs: [ADR-0001, ADR-0006, ADR-0014]
openspec_change: openspec/changes/s2-05-churn-model/
---

# Churn risk prediction model and weekly recalculation

## Objective

DistriLux commercial teams need advance warning before active customers stop purchasing rather than reacting after 60–90 days of silence. This change benchmarks supervised churn prediction models out-of-time against the `days_since_last_order > 60` heuristic (`RN-18`), adds the `ChurnRisk` storage contract (`churn_risks`), and delivers an idempotent weekly Python scoring pipeline that persists each active customer's `HIGH` / `MEDIUM` / `LOW` band, plain-Portuguese `mainReason`, and `calculatedAt` timestamp (`RN-20`).

## Change made

- Added enum `ChurnRiskBand` (`HIGH`, `MEDIUM`, `LOW`) and model `ChurnRisk` (`@@map("churn_risks")`, `@unique` on `customerCode`, `@@index([band])`) to `prisma/schema.prisma`, additive migration `prisma/migrations/20261204120000_s2_05_churn_risk/migration.sql`, and regenerated Prisma client types in `src/shared/database/generated/`.
- Built the comparative validation report `data/notebooks/validacao.ipynb` (un-ignored in `.gitignore` while keeping scratch notebooks under `data/notebooks/*` ignored), benchmarking `LogisticRegression`, `MLPClassifier`, and `XGBClassifier` (Base Gold features vs. `FE_1: rev_change_ratio`) with 3-fold expanding-window temporal cross-validation (`<= 2026-03`) and unseen out-of-time evaluation (`2026-04 .. 2026-06`).
- Implemented `data/pipeline/churn_model.py` (`scikit-learn==1.9.1`, `scipy==1.17.1` in `data/requirements.txt`) with:
  - Strict active-only chronological split (`split_active_temporal_datasets`, keeping `days_since_last_order < 90` and non-null `churned_90d` with zero date shuffling).
  - Leak-free **Strategy B** dual-threshold calibration (`calibrate_strategy_b_thresholds`) on 3-fold expanding-window out-of-fold predictions inside `<= 2026-03` (`t_high = t_KS*`, `t_medium` at `>= 90%` OOF CV recall).
  - Champion ElasticNet `LogisticRegression` pipeline (`MinMaxScaler` + `OneHotEncoder(handle_unknown="ignore")` + minority-class loss weight `pos_weight`), out-of-time validation metrics against `days_since_last_order > 60`, per-customer feature-contribution attribution (`_extract_customer_driver_scores`), and plain-Portuguese explanation generation (`build_main_reason_pt`, `RN-20`).
  - Transactional single-row persistence (`InMemoryChurnRiskStore` and `PostgresChurnRiskStore` via `INSERT ... ON CONFLICT (customer_code) DO UPDATE` plus deletion of stale rows for customers who crossed `>= 90` days without ordering) and CLI (`--database-url`, `--train-cutoff-month`, `--dry-run`).
- Added automated tests in `data/tests/test_churn_model.py` (7 unit/pipeline tests wired into `.github/workflows/ci.yml`), PostgreSQL integration tests in `src/shared/database/churn-risk-storage.integration.test.ts` (3 tests), `"data/.venv/**"` ignore in `eslint.config.mjs`, and the scheduled weekly workflow `.github/workflows/churn-risk-weekly.yml` (`cron: "0 6 * * 1"` + `workflow_dispatch`).
- Recorded model selection, Strategy B thresholds, and weekly batch architecture in `docs/adr/0014-churn-risk-model.md`.
- Review fixes (PR #24): merged `develop`, renumbered the ADR from `0011` to `0014` (`0011` is the credit check ADR and `0013` is reserved for the triage model ADR), and moved the migration to `20261204120000_s2_05_churn_risk`. Added `data/tests/test_churn_model_postgres.py` (ephemeral PostgreSQL with the Prisma migrations) for the stored rows of two runs, the removal of a customer no longer active, and `calculated_at` in UTC, plus `data/tests/test_churn_weekly_workflow.py` (wired into CI). `PostgresChurnRiskStore` now writes `calculated_at` as UTC, and the weekly workflow no longer skips with success when `DATABASE_URL` is missing.

## Resulting behavior

- Training fits exclusively on active labeled snapshots (`days_since_last_order < 90`) on or before `2026-03` (`1,693` rows) and calibrates Strategy B thresholds strictly out-of-fold inside `<= 2026-03` (`t_medium = 0.106`, `t_high = 0.190`).
- On unseen out-of-time snapshots (`2026-04 .. 2026-06`, `323` active rows, `15` churn events across `10` distinct customers), the simple `days_since_last_order > 60` rule achieves **`0.0%`** 30-day advance recall (`days_since_last_order <= 60`) and `26.7%` overall recall (`KS = 0.2504`), whereas the champion `LogisticRegression` achieves **`72.7%`** 30-day advance recall (exceeding the `>= 70%` `RN-18` goal), **`80.0%`** overall recall, **`90.0%` (`9/10`)** unique-customer recall, `Test KS = 0.6604`, and `Test AUROC = 0.8932`, with monotonic unseen churn rates across Strategy B bands (`LOW = 0.50%`, `MEDIUM = 3.51%`, `HIGH = 18.18%`).
- Scoring evaluates only each customer's latest active snapshot (`2026-09`, `109` active customers: `23 HIGH`, `15 MEDIUM`, `71 LOW`), excludes pre-first-order and already-lost (`>= 90` days) accounts, prunes stale rows for newly lost accounts, and assigns concrete Portuguese explanations (e.g., `"Comprou 87% menos nos últimos 3 meses"` for `C0079`, `"Está há 78 dias sem realizar pedidos"` for `C0061`).
- Re-running the pipeline updates `churn_risks` in place (`109` total rows = `109` distinct `customer_code`s) and refreshes `calculated_at` without duplicating records; direct duplicate inserts on `customer_code` are rejected (`P2002`).
- `calculated_at` holds the UTC instant of the run whatever the database session time zone; before the review fix a database in `America/Recife` stored `06:00 UTC` as `03:00`.
- Without the `DATABASE_URL` secret the weekly run fails with the CLI error instead of ending green without recalculating.

## Impact

- **API / OpenAPI:** No HTTP routes, controllers, Zod schemas, or OpenAPI 3.1 endpoints are added or changed (`openapi.json` unchanged).
- **Database / Migrations:** Adds enum `ChurnRiskBand` and table `churn_risks` (`20261204120000_s2_05_churn_risk`); existing tables and applied migrations are untouched. Rollback is a corrective migration dropping `churn_risks` and `ChurnRiskBand` plus disabling `churn-risk-weekly.yml`.
- **Security and privacy:** Consumes `DATABASE_URL` from environment/CLI without logging connection secrets, tokens, or personal data.
- **Observability:** CLI outputs structured run metrics (`train_rows`, `valid_rows`, `t_medium`, `t_high`, baseline vs. model 30-day advance recall, band counts, and top-5 `HIGH` sample codes/reasons).
- **ADR decision:** Created `ADR-0014` (`docs/adr/0014-churn-risk-model.md`) because `ChurnRisk` establishes a durable cross-sprint PostgreSQL contract (`S2-02`, `F27`, `F16`), defines risk-band cutoff invariants, and introduces `scikit-learn` + weekly scheduled execution.

## Validations executed

- **Red (Python):** `data\.venv\Scripts\python.exe -m pytest data/tests/test_churn_model.py -v` -> Exit code 1 (`7 failed in 2.30s` on behavioral assertions).
- **Red (Prisma / PostgreSQL 17 integration):** `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts src/shared/database/churn-risk-storage.integration.test.ts` -> Exit code 1 (`3 failed`: `AssertionError: expected 'undefined' to be 'object'`).
- **Green (Python):** `data\.venv\Scripts\python.exe -m pytest data/tests/test_churn_model.py -v` -> Exit code 0 (`7 passed in 18.41s`).
- **Green (Prisma / PostgreSQL 17 integration):**
  - `node node_modules/prisma/build/index.js generate` -> Exit code 0 (`Generated Prisma Client (7.10.1)`).
  - `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts src/shared/database/churn-risk-storage.integration.test.ts` -> Exit code 0 (`Test Files 1 passed (1), Tests 3 passed (3)`).
- **Refactor (Python & Prisma integration):**
  - `data\.venv\Scripts\python.exe -m pytest data/tests/test_churn_model.py -v` -> Exit code 0 (`7 passed in 10.83s`).
  - `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts src/shared/database/churn-risk-storage.integration.test.ts` -> Exit code 0 (`Test Files 1 passed (1), Tests 3 passed (3)`).
- **End-to-end execution against populated PostgreSQL (`localhost:5433`, 2 consecutive runs):**
  - `node node_modules/prisma/build/index.js migrate deploy` -> Applied `20261203180000_s2_05_churn_risk` (Exit code 0), renamed to `20261204120000_s2_05_churn_risk` after merging `develop`, which already had a migration with the same timestamp.
  - Run 1 & Run 2 (`python -m data.pipeline.churn_model`): `[PERSISTED] train_rows=1693 | valid_rows=323 | t_medium=0.106 | t_high=0.190 | baseline_advance_30d=0.0% | model_advance_30d=72.7% | model_recall=80.0% | active_scored=109 (HIGH=23, MEDIUM=15, LOW=71)` -> `DB_COUNTS: total_rows=109 | distinct_customer_code=109`.
  - Verified top 5 `HIGH`-risk customers against `churn_features` (`2026-09`): `C0061` (`prob=0.833`, `78d` without orders), `C0085` (`prob=0.678`, `63d` without orders), `C0079` (`prob=0.644`, `R$ 21,548 -> R$ 2,782`, `"Comprou 87% menos nos últimos 3 meses"`), `C0003` (`prob=0.564`, `57d` without orders), and `C0037` (`prob=0.481`, `R$ 41,011 -> R$ 19,262`, `"Comprou 53% menos nos últimos 3 meses"`).
- **Full repository quality gates:**
  - `data\.venv\Scripts\python.exe -m pytest data/tests/test_cleaners.py data/tests/test_load_history.py data/tests/test_churn_features.py data/tests/test_churn_model.py -v` -> Exit code 0 (`138 passed in 19.97s`).
  - `pnpm verify` (`typecheck`, `lint`, `test`, `test:architecture`, `spec:validate`, `openapi:check`, `skills:check`) -> Exit code 0 (`34 passed, 347 tests; 3 architecture tests; 20/20 OpenSpec items valid; OpenAPI & skills checks passed`).
  - `node node_modules/vitest/vitest.mjs run --coverage --exclude "**/*.integration.test.ts"` -> Exit code 0 (`34 passed, 347 tests; 95.69% statements, 95.04% branches, 93.33% functions, 95.55% lines`).
  - `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts` -> Exit code 0 (`Test Files 20 passed (20), Tests 201 passed (201)`).
  - `pnpm build` -> Exit code 0.

- **Review fixes (PR #24, 2026-12-04):**
  - Red: `pytest data/tests/test_churn_weekly_workflow.py data/tests/test_churn_model_postgres.py` -> 2 failed (`exit 0` in the workflow; `calculated_at` stored as `03:00` instead of `06:00` with the database in `America/Recife`), 3 passed (the stored rows of two runs and the CLI error were already correct).
  - Green: `pytest data/tests` -> 144 passed.

## Related artifacts

- Proposal: `openspec/changes/s2-05-churn-model/proposal.md`
- Specifications: `openspec/changes/s2-05-churn-model/specs/churn-risk-prediction/spec.md`
- Design: `openspec/changes/s2-05-churn-model/design.md`
- Tasks: `openspec/changes/s2-05-churn-model/tasks.md`
- Related ADRs: `docs/adr/0014-churn-risk-model.md`, `docs/adr/0006-historical-data-pipeline.md`, `docs/adr/0001-sprint-1-data-model.md`

## Usage

```bash
# Dry-run training, out-of-time validation, and active scoring in memory
python -m data.pipeline.churn_model --database-url "$DATABASE_URL" --dry-run

# Persist active customer risk bands and Portuguese explanations into churn_risks
python -m data.pipeline.churn_model --database-url "$DATABASE_URL"
```

Weekly recalculation runs automatically every Monday at `06:00 UTC` (`03:00 America/Recife`) via `.github/workflows/churn-risk-weekly.yml` (or on demand via `workflow_dispatch`).

## Implementation notes

- On Windows with `core.autocrlf=true`, untouched repository files report CRLF differences under global `pnpm format:check`; every file added or modified in this branch is formatted with Prettier (`LF`).
- `eslint.config.mjs` now ignores `data/.venv/**` so installing `scikit-learn` (which ships HTML/JS repr assets inside `site-packages`) does not trigger ESLint on third-party virtualenv files.
