---
title: ADR-0014
status: proposed
date: 2026-12-03
owners:
  - Gabriel
tags:
  - data
  - ml
  - churn
  - postgresql
  - sprint-2
supersedes: null
superseded_by: null
---

# 0014: Churn risk prediction model, risk-band thresholds, and weekly recalculation architecture

## Context

DistriLux commercial teams currently identify lost B2B accounts only after prolonged inactivity, whereas Sprint 1 materialized the Gold-layer `ChurnFeature` panel (`s1-08-churn-features`, `churn_features`) across `120` customers and `21` monthly snapshots (`2025-01` through `2026-09`). Under `RN-18`, churn risk is defined as the probability that an **active** customer (`days_since_last_order < 90`) reaches `90` or more consecutive days without an invoiced order during the next `90` calendar days, with a target of flagging at least `70%` of churning customers as High Risk with at least `30` days' advance notice (`days_since_last_order <= 60`), beating the simple heuristic `days_since_last_order > 60`.

Under `RN-20`, every active customer risk assessment must carry:

1. A discrete risk band (`HIGH`, `MEDIUM`, or `LOW`),
2. A plain-Portuguese explanation (`main_reason`) stating the concrete behavioral factor that weighed most for that customer, and
3. The timestamp of the latest calculation (`calculated_at`), refreshed weekly without duplicating rows.

Three durable cross-cutting choices are required because downstream features (`S2-02` customer sheet, Sprint 3 `F27` web risk list, and `F16` mobile app) consume the persisted table directly from PostgreSQL:

1. Which supervised model family and feature set are deployed in `data/pipeline/churn_model.py`,
2. How continuous churn probabilities map to `HIGH`, `MEDIUM`, and `LOW` bands without temporal or holdout leakage, and
3. Where and how the weekly recalculation runs relative to the Node.js API and PostgreSQL database (`ADR-0006`).

## Decision

1. **Active-only temporal modeling (`Scenario B`) with relative revenue acceleration (`rev_change_ratio`):**
   - Training and validation filter strictly to active snapshots (`days_since_last_order < 90`) with known `churned_90d` (`2,016` rows across `2025-01 .. 2026-06`; `~17.7:1` class imbalance), split chronologically into **Train (`month <= "2026-03"`, `1,693` rows)** and **Unseen Out-of-Time Test (`2026-04 .. 2026-06`, `323` rows)** with zero shuffling.
   - Alongside the six Gold features (`orders_last_3m`, `revenue_last_3m_cents`, `revenue_prev_3m_cents`, `days_since_last_order`, `overdue_receivables`, `segment`), we compute `rev_change_ratio = (revenue_last_3m_cents - revenue_prev_3m_cents) / revenue_prev_3m_cents` (`0.0` when `revenue_prev_3m_cents == 0`) to capture proportional purchasing deceleration across heterogeneous customer sizes.
   - We deploy the Grand Podium champion from `data/notebooks/validacao.ipynb` — **ElasticNet-regularized `LogisticRegression`** (`C = 0.2723`, `l1_ratio = 0.7190`, `pos_weight = 3.8185`, `fit_intercept = False`, `tol = 5.395e-5`, with `MinMaxScaler` on numerical features justified by D'Agostino-Pearson $p \ll 0.05$ + `OneHotEncoder(handle_unknown="ignore")` on `segment` inside a `scikit-learn` `Pipeline`) in `data/pipeline/churn_model.py`, which tied `LogReg + FE1` at `#1` on Temporal CV (`Mean CV KS = 0.7499`, `OOF AUROC = 0.8905`) ahead of `XGBClassifier` (`0.7478`) and `MLPClassifier` (`0.7391`), while computing `rev_change_ratio` alongside model contributions for behavioral explanation (`RN-20`).

2. **Leak-free Strategy B risk-band cutoffs derived from Expanding-Window Temporal CV (`HIGH`, `MEDIUM`, `LOW`):**
   - Hyperparameters and **Strategy B** dual decision thresholds are estimated **exclusively** on 3-fold expanding-window out-of-fold validation predictions inside `<= 2026-03` (`Fold 1: <= 2025-09 -> 2025-10..11`, `Fold 2: <= 2025-11 -> 2025-12..2026-01`, `Fold 3: <= 2026-01 -> 2026-02..03`) — never from the `2026-04 .. 2026-06` holdout set:
     - **`t_high`** = $t_{\text{KS}}^*$ maximizing out-of-fold $\text{TPR} - \text{FPR}$ (`0.190` on PostgreSQL data),
     - **`t_medium`** = largest probability $\le t_{\text{high}}$ capturing at least `90%` of out-of-fold CV churn events (`0.106` on PostgreSQL data).
   - Predicted probabilities $p \in [0.0, 1.0]$ on each active customer's latest snapshot map deterministically to `ChurnRiskBand`:
     - **`HIGH`:** $p \ge t_{\text{high}}$ (`20.4%` of unseen Test base, **`18.18%` observed churn rate**, capturing `80.0%` of Test churns)
     - **`MEDIUM`:** $t_{\text{medium}} \le p < t_{\text{high}}$ (`17.6%` of unseen Test base, **`3.51%` observed churn rate**)
     - **`LOW`:** $p < t_{\text{medium}}$ (`61.9%` of unseen Test base, **`0.50%` observed churn rate**)
   - On the unseen `2026-04 .. 2026-06` window, the simple heuristic (`days_since_last_order > 60`) achieves `0.0%` (`0/11`) 30-day advance recall on `days_since_last_order <= 60` (`26.7%` overall row recall, `40.0%` unique-customer recall, `KS = 0.2504`), whereas our champion `LogisticRegression` exceeds the `>= 70%` `RN-18` target (**`72.73%`** on `days_since_last_order <= 60`, **`80.0%`** overall row recall, **`90.0%` (`9/10`)** unique-customer recall, `Test KS = 0.6604`, `Test AUROC = 0.8932`, `Brier MSE = 0.0487`).

3. **Deterministic plain-Portuguese `mainReason` (`RN-20`) and single-row `ChurnRisk` contract:**
   - `prisma/schema.prisma` defines `enum ChurnRiskBand { HIGH MEDIUM LOW }` and `model ChurnRisk` (`@@map("churn_risks")`) with `customerCode` (`@unique`, `@map("customer_code")`), `band`, `probability`, `mainReason` (`@map("main_reason")`), `snapshotMonth` (`@map("snapshot_month")`), and `calculatedAt` (`@map("calculated_at")`).
   - Each active customer's `mainReason` is generated in plain Portuguese from the highest positive standardized log-odds contribution ($w_j \cdot x_j$) on their latest snapshot (e.g., `"Comprou 75% menos nos últimos 3 meses"`, `"Está há 52 dias sem realizar pedidos"`, `"Possui 2 títulos vencidos em aberto"`, or `"Apenas 1 pedido faturado nos últimos 3 meses"`).
   - Every recalculation executes in a single PostgreSQL transaction: `ON CONFLICT (customer_code) DO UPDATE` refreshes existing active customers without duplicating rows, and deletes stale `churn_risks` rows for customers whose latest `days_since_last_order` is `>= 90` or `NULL`.

4. **Where and when it runs (weekly batch boundary):**
   - Training and scoring run in the isolated Python 3.11+ pipeline (`python -m data.pipeline.churn_model`, extending `ADR-0006` with `scikit-learn` and `scipy`), triggered weekly every Monday at `06:00 UTC` (`03:00 America/Recife`) via `.github/workflows/churn-risk-weekly.yml` (`schedule` + `workflow_dispatch`) and runnable via OS/container cron in deployed environments, writing directly to PostgreSQL so the Node.js API reads `churn_risks` with zero Python runtime coupling.
   - The weekly workflow has no skip: without the `DATABASE_URL` secret the CLI exits with an error and the run fails, so stale risks are noticed. Where the recalculation runs in deployed environments (this workflow, which needs the database reachable from GitHub Actions, or a cron next to the database) is still open.
   - `calculated_at` is written as the UTC instant, matching how Prisma reads `TIMESTAMP(3)` columns, whatever the database session time zone.

## Consequences

### Positive

- Achieves `> 70%` 30-day advance churn detection (`days_since_last_order <= 60`) where the `> 60 days` rule structurally scores `0.0%`, while maintaining transparent per-customer feature attributions in Portuguese (`RN-20`).
- Preserves strict module and runtime isolation (`ADR-0006`): the Express/TypeScript API serves `churn_risks` via standard Prisma queries without bundling Python or ML wheels into the API container.
- Guarantees one current row per active customer (`customer_code @unique`), making downstream joins in `S2-02`, `F27`, and `F16` trivial and idempotent.

### Negative

- Weekly batch scoring means intra-week orders or payments update `churn_risks` on the next scheduled or manual (`workflow_dispatch` / CLI) run rather than synchronously on every order event, which is acceptable under `RN-20` (`calculated_at` is explicitly displayed).
- `prisma/schema.prisma` and the parameterized SQL in `PostgresChurnRiskStore` must stay synchronized whenever `churn_risks` columns evolve.

## Alternatives considered

### Heuristic recency rule only (`days_since_last_order > 60`)

Zero ML dependencies, but rejected because any threshold above 60 days alerts with fewer than 30 days left before the 90-day churn mark (`0.0%` advance recall on `days_since_last_order <= 60`, `26.7%` overall recall on `2026-04 .. 2026-06`), failing `RN-18`.

### Deploying `XGBClassifier` or `MLPClassifier` in the production pipeline

Both `MLPClassifier` and `XGBClassifier` are benchmarked in `data/notebooks/validacao.ipynb` using the identical temporal CV protocol. Rejected as the default production scorer because on small B2B cohorts (`1,693` training snapshots, `93` positives) regularized `LogisticRegression` matches or exceeds out-of-time generalization while adding lightweight dependencies (`scikit-learn` only vs. `100 MB+` `xgboost` wheels in CI) and providing exact native linear log-odds contributions for `mainReason` without `shap`.

### Synthetic oversampling (`SMOTE` / `RandomOverSampler`) or random K-Fold CV

Rejected because duplicating or interpolating rows across customer-month panels breaks chronological structure and leaks future purchasing regimes into earlier folds; loss-level `pos_weight` inside expanding temporal folds handles the `~17.7:1` imbalance without distorting time.

### Running Python inference inside the Node.js API process

Rejected because spawning Python subprocesses from Express couples HTTP latency and container image size to ML libraries, whereas `RN-20` specifies weekly batch recalculation stored in PostgreSQL.

## References

- OpenSpec change `openspec/changes/s2-05-churn-model/`
- Task specification `S2-05-churn-model` (`F26 — Modelo de Previsão de Risco de Churn`)
- Business rules `RN-18` and `RN-20` in the DistriLux PRD
- Related ADRs: `ADR-0001` (Sprint 1 data model) and `ADR-0006` (Python data pipeline in `data/`)
- Validation notebook `data/notebooks/validacao.ipynb`
