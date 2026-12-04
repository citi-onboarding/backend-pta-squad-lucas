## Context

See `proposal.md` for motivation and scope, and `specs/churn-risk-prediction/spec.md` for behavioral requirements. Sprint 1 merged the core PostgreSQL schema (`ADR-0001`), the Python 3.11+ data pipeline boundary (`ADR-0006`), and the Gold-layer `ChurnFeature` panel (`s1-08-churn-features`, `churn_features`), which stores monthly point-in-time behavioral features (`orders_last_3m`, `revenue_last_3m_cents`, `revenue_prev_3m_cents`, `days_since_last_order`, `overdue_receivables`, `segment`) and leak-free `churned_90d` outcomes (`null` before a customer's first invoiced order, `null` when `days_since_last_order >= 90` per `RN-18`, and `null` in the final 3 months lacking a 90-day forward horizon). Downstream consumers (`S2-02` customer profile, Sprint 3 `F27` web risk list, and `F16` mobile app) read current customer risk directly from PostgreSQL via Prisma.

## Goals / Non-Goals

**Goals:**

- Add `ChurnRiskBand` (`HIGH`, `MEDIUM`, `LOW`) and `ChurnRisk` (`@@map("churn_risks")`, `@unique` on `customerCode`) to `prisma/schema.prisma` via a strictly additive migration.
- Benchmark `LogisticRegression`, `MLPClassifier`, and `XGBClassifier` (with engineered `rev_change_ratio`) in `data/notebooks/validacao.ipynb` using expanding-window temporal cross-validation inside `<= 2026-03` and unseen out-of-time evaluation on `2026-04 .. 2026-06` against the `days_since_last_order > 60` baseline.
- Implement pure, deterministic Python training, scoring, band-mapping, and Portuguese explanation functions in `data/pipeline/churn_model.py` decoupled from database I/O (`InMemoryChurnRiskStore` + `PostgresChurnRiskStore`).
- Provide an automated weekly recalculation schedule and record the durable contract, cutoffs, and execution boundary in `docs/adr/0014-churn-risk-model.md`.

**Non-Goals:**

- Adding Express routes, controllers, or OpenAPI schemas (deferred to `S2-02` and `F27`).
- Mutating `churn_features` or any ERP-synchronized table.

## Decisions

### D1: Additive `ChurnRisk` table keyed uniquely by `customerCode`

- **Choice:** Define enum `ChurnRiskBand { HIGH MEDIUM LOW }` and model `ChurnRisk` (`@@map("churn_risks")`) with `id` (`uuid`), `customerCode` (`String @unique @map("customer_code")`, matching `customers.erp_id` and `churn_features.customer_code`), `band` (`ChurnRiskBand`), `probability` (`Float`), `mainReason` (`String @map("main_reason")`), `snapshotMonth` (`String @map("snapshot_month")`), `calculatedAt` (`DateTime @map("calculated_at")`), `createdAt`, and `updatedAt`. During each recalculation run, active customers (`days_since_last_order < 90` in the latest snapshot month) are upserted via `ON CONFLICT (customer_code) DO UPDATE`, and stale rows belonging to customers who are no longer active (`days_since_last_order >= 90`) are pruned within the same transaction.
- **Rationale:** Downstream screens (`S2-02`, `F27`, `F16`) require a fast `O(1)` lookup of each active customer's current risk band, explanation, and calculation date (`RN-20`) without scanning historical runs or deduplicating multiple weekly rows. Keying by `customerCode` matches `ChurnFeature`, `HistoricalOrderItem`, and `HistoricalReceivable`.
- **Alternatives rejected:** Appending a new row every week (`(customerCode, calculatedAt)` unique key), which directly violates the task requirement that rerunning updates in place without duplicating rows and complicates downstream queries; storing risk columns directly inside `customers`, which violates ERP ownership boundaries (`ADR-0006`, `RN-09`).

### D2: Leak-free temporal split, Strategy B dual-threshold calibration, and feature set

- **Choice:** Train exclusively on active snapshots (`days_since_last_order < 90` and `churned_90d IS NOT NULL`) with `month <= "2026-03"` (`1,693` rows across 15 months), tune hyperparameters across 3-fold expanding-window temporal CV inside `<= 2026-03` (Fold 1 `<= 2025-09` → `2025-10..11`; Fold 2 `<= 2025-11` → `2025-12..2026-01`; Fold 3 `<= 2026-01` → `2026-02..03`), and calibrate **Strategy B** dual thresholds strictly on out-of-fold Temporal-CV predictions (`<= 2026-03`):
  - `t_high` = $t_{\text{KS}}^*$ (maximizing out-of-fold $\text{TPR} - \text{FPR}$, yielding `0.190` on PostgreSQL data),
  - `t_medium` = highest probability $\le t_{\text{high}}$ capturing at least `90%` of out-of-fold CV churn events (`0.106` on PostgreSQL data).
  - Predicted probabilities $p \in [0, 1]$ map into bands via `HIGH` ($p \ge t_{\text{high}}$), `MEDIUM` ($t_{\text{medium}} \le p < t_{\text{high}}$), and `LOW` ($p < t_{\text{medium}}$), achieving monotonic unseen Test churn rates (`LOW = 0.50%`, `MEDIUM = 3.51%`, `HIGH = 18.18%`).
- **Rationale:** Computing `t_high` or `t_medium` on `2026-04 .. 2026-06` would leak unseen holdout labels into threshold calibration. Strategy B (`90%` CV recall anchor for `t_medium`) keeps `61.9%` of healthy test snapshots in `LOW` (`0.50%` churn) while concentrating `93.3%` of churns inside `MEDIUM + HIGH` (vs. a `95%` CV recall target, which inflated `MEDIUM` to `47.7%` of the base). Minority-class imbalance (`~17.7:1`) is handled via training-loss class weighting (`pos_weight = 3.8185`) rather than synthetic oversampling (`SMOTE` / `RandomOverSampler`), preserving strict temporal ordering.
- **Alternatives rejected:** Random K-Fold cross-validation or synthetic oversampling (breaks temporal ordering and leaks future patterns); computing thresholds on the `2026-04 .. 2026-06` holdout set (threshold leakage); `95%` CV recall target for `MEDIUM` (over-populates `MEDIUM` to nearly half the active portfolio).

### D3: ElasticNet `LogisticRegression` champion and deterministic plain-Portuguese `mainReason` (`RN-20`)

- **Choice:** Deploy the Grand Podium champion from `data/notebooks/validacao.ipynb` — **ElasticNet-regularized `LogisticRegression`** (`C = 0.2723`, `l1_ratio = 0.7190`, `pos_weight = 3.8185`, `fit_intercept = False`, `tol = 5.395e-5`, with `MinMaxScaler` + `OneHotEncoder(handle_unknown="ignore")` inside a `scikit-learn` `Pipeline`; note `Base` and `Base + FE1` tied at `Mean CV KS = 0.7499`, `OOF AUROC = 0.8905`, ahead of `XGBoost` `0.7478` and `MLP` `0.7391`). For each scored active customer, rank the customer's standardized adverse churn drivers (comparing per-feature linear log-odds contributions alongside relative quarter-over-quarter revenue drop `rev_change_ratio`) and emit a concrete plain-Portuguese sentence (`RN-20`), such as:
  - `"Comprou X% menos nos últimos 3 meses"` when quarter-over-quarter revenue dropped substantially,
  - `"Está há N dias sem realizar pedidos"` when recency dominates,
  - `"Possui N título(s) vencido(s) em aberto"` when overdue receivables dominate,
  - `"Apenas N pedido(s) faturado(s) nos últimos 3 meses"` when low order frequency dominates, or
  - `"Compras regulares e sem sinais recentes de queda"` for `LOW`-risk customers with zero adverse drivers.
- **Rationale:** ElasticNet `LogisticRegression` achieved `Test KS = 0.6604`, `Test AUROC = 0.8932`, `80.0%` overall active recall, `90.0%` (`9/10`) unique-customer recall, and **`72.73%` 30-day advance churn recall** on `days_since_last_order <= 60` (beating `RN-18`'s `>= 70%` goal and the `> 60 days` heuristic's `0.0%`), with zero train/validation/test overfitting (`Brier MSE` `0.0513` / `0.0484` / `0.0487`), `< 1s` deterministic runtime, lightweight CI dependencies (`scikit-learn`, `scipy`), and native linear attributions.
- **Alternatives rejected:** Generic static text per band (violates `RN-20` requirement that the reason reflect the customer's concrete driver); shipping a 100 MB+ `xgboost`/`shap` bundle into PR CI when regularized `LogisticRegression` meets the `>= 70%` advance-warning target with native linear contributions.

### D4: Weekly execution via scheduled GitHub Actions workflow + CLI entrypoint

- **Choice:** Expose `python -m data.pipeline.churn_model` (supporting `--dry-run` and `--database-url`) and schedule weekly automated execution via a dedicated `.github/workflows/churn-risk-weekly.yml` cron workflow (`0 6 * * 1`, Mondays at 06:00 UTC / 03:00 BRT, plus `workflow_dispatch`) that runs `churn_features` followed by `churn_model` against `DATABASE_URL`, documented alongside local/container cron invocation in `ADR-0014`.
- **Rationale:** Keeps the Node.js API container free of a Python 3.11 + `scikit-learn` runtime dependency (`ADR-0006` separation of runtimes), uses zero GitHub Actions minutes on PRs (runs once per week), and allows one-click manual recalculation via `workflow_dispatch` or CLI.
- **Alternatives rejected:** Embedding a `child_process` Python runner inside the Node.js Express container (bloats the production Node image with Python + ML wheels and couples API startup to batch ML jobs).

### D5: Create `ADR-0014` (`docs/adr/0014-churn-risk-model.md`)

- **Choice:** Record model selection (`LogisticRegression` vs. `MLP` / `XGBoost` benchmarked in `validacao.ipynb`), `HIGH` / `MEDIUM` / `LOW` threshold policy, `ChurnRisk` data contract, and weekly execution boundary in `docs/adr/0014-churn-risk-model.md` and index it in `docs/adr/README.md`.
- **Rationale:** Both `docs/adr/README.md` triggers fire: `ChurnRisk` establishes a durable cross-sprint data contract (`S2-02`, `F27`, `F16`), and `scikit-learn` + weekly scheduled scoring introduce a new ML dependency and operational boundary.

## Risks / Trade-offs

- **[Small positive sample size in monthly B2B cohorts (`108` active churn events across 18 labeled months)]** → Mitigation: Use low-variance regularized linear modeling with `pos_weight` tuning on expanding temporal folds and freeze thresholds out-of-fold rather than overfitting deep trees on small cohorts.
- **[Schema drift between `prisma/schema.prisma` and raw `psycopg` SQL in `churn_model.py`]** → Mitigation: Verify round-trip persistence against the migrated PostgreSQL schema via integration tests (`pnpm test:integration` and `pytest`).
- **[Customers crossing 90 days of inactivity between weekly runs]** → Mitigation: Prune `churn_risks` rows whose latest snapshot has `days_since_last_order >= 90` inside the same transaction as active-customer upserts so `churn_risks` strictly reflects active customers (`RN-18`).

## Migration Plan

1. Add `ChurnRiskBand` and `ChurnRisk` to `prisma/schema.prisma`, generate an additive migration (`pnpm db:migrate`), and regenerate the Prisma client (`pnpm db:generate`).
2. Update `data/requirements.txt` (`scikit-learn`, `scipy`) and `.github/workflows/ci.yml` (`data-pipeline` pytest list), and add `.github/workflows/churn-risk-weekly.yml`.
3. Run `pytest data/tests/test_churn_model.py` and `python -m data.pipeline.churn_model` twice against PostgreSQL to verify idempotent single-row updates per active customer.
4. Rollback: Drop `churn_risks` and `ChurnRiskBand` via a corrective migration and disable `churn-risk-weekly.yml`; no existing portal or ERP tables are affected.
