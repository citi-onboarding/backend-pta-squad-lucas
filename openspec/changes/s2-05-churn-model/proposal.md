## Why

DistriLux currently relies on reactive manual follow-up after customers have already stopped ordering, whereas the Gold-layer `ChurnFeature` panel (`s1-08-churn-features`) now provides leak-free monthly purchasing and receivable trajectories across all customers. Training an out-of-time churn risk model (`F26`, `RN-18`) and persisting weekly risk bands and plain-Portuguese explanations (`ChurnRisk`, `RN-20`) enables commercial teams to intervene at least 30 days before a customer reaches 90 days of inactivity and unblocks the customer risk badge (`S2-02`) and Sprint 3 risk lists (`F27`, `F16`).

## What Changes

- Add an additive Prisma enum `ChurnRiskBand` (`HIGH`, `MEDIUM`, `LOW`) and model `ChurnRisk` (`@@map("churn_risks")`) keyed uniquely per customer (`customerCode @unique`), storing the predicted 90-day churn probability, risk band, plain-Portuguese `mainReason`, reference `snapshotMonth`, and `calculatedAt` timestamp (`RN-20`), together with an additive Prisma migration and regenerated client.
- Benchmark the simple heuristic baseline (`days_since_last_order > 60`) against supervised machine learning candidates (`LogisticRegression`, `MLPClassifier`, and `XGBClassifier` with engineered quarter-over-quarter relative revenue change `rev_change_ratio`) using strict chronological splitting (train `<= 2026-03`, unseen out-of-time validation `2026-04 .. 2026-06`) and expanding-window temporal cross-validation in `data/notebooks/validacao.ipynb`.
- Implement `data/pipeline/churn_model.py` and automated tests in `data/tests/test_churn_model.py` to train the selected model on active customer snapshots (`days_since_last_order < 90`), validate 30-day advance churn recall against the `> 60 days` heuristic, score each active customer's latest snapshot, map probabilities into `HIGH` / `MEDIUM` / `LOW` bands using leak-free Temporal-CV thresholds, and generate a human-readable Portuguese `mainReason` (`RN-20`).
- Persist active-customer risk records idempotently (`UPSERT` on `customer_code` without duplicating rows across reruns) and configure an automated weekly recalculation schedule recording `calculatedAt`.
- Record the model selection, risk-band thresholds, and weekly execution architecture in `docs/adr/0011-churn-risk-model.md`.

### In Scope

- Additive `ChurnRiskBand` and `ChurnRisk` Prisma schema definitions, additive migration, and database constraint tests.
- Out-of-time baseline (`days_since_last_order > 60`) and ML model training, validation report (`data/notebooks/validacao.ipynb`), active-customer scoring, risk-band assignment, plain-Portuguese `mainReason` generation, idempotent persistence, and weekly recalculation scheduling.
- Automated Python unit/pipeline tests (`data/tests/test_churn_model.py`), CI data-pipeline test integration, and `ADR-0011`.

### Out of Scope (Non-Goals)

- Exposing HTTP API endpoints, controllers, Zod request/response schemas, or OpenAPI 3.1 routes for churn risk lists or customer cards (owned by `S2-02`, `F27`, and `F16`).
- Building web portal or mobile UI screens for at-risk customers (Sprint 3 `F27` and `F16`).
- Modifying raw historical cleaning (`s1-07-history-load`), Gold feature window definitions (`s1-08-churn-features`), or ERP-synchronized tables (`customers`, `orders`, `receivables`).
- Scoring already-lost customers (`days_since_last_order >= 90`) or pre-first-order rows (`days_since_last_order IS NULL`) as active churn-risk targets (`RN-18`).

## Capabilities

### New Capabilities

- `churn-risk-prediction`: Out-of-time 90-day churn probability modeling, baseline heuristic comparison, active-customer risk-band classification (`HIGH`, `MEDIUM`, `LOW`), plain-Portuguese primary reason generation, and idempotent weekly recalculation in `churn_risks`.

### Modified Capabilities

<!-- None: existing capability requirements remain unchanged. -->

## Impact

- **Business:** Flags active customers showing early purchasing deceleration or overdue receivables at least 30 days before reaching 90 days without an invoiced order (`RN-18`), delivering actionable `HIGH` / `MEDIUM` / `LOW` bands and plain-Portuguese explanations (`RN-20`) refreshed weekly.
- **API:** No HTTP endpoints, controllers, or OpenAPI 3.1 contracts are added or modified in this change.
- **Database / Migrations:** Adds one additive Prisma migration creating enum `ChurnRiskBand` and table `churn_risks` (`@@unique([customerCode])`); existing tables and applied migrations remain untouched.
- **Security:** Reads `churn_features` and writes `churn_risks` using environment-configured database credentials without logging customer identifiers, commercial values, or connection secrets.
- **Observability:** CLI and scheduled runs emit structured summary counts (training rows, out-of-time baseline vs. model metrics, active customers scored per band, and `calculatedAt` timestamp).
- **Documentation:** Adds OpenSpec artifacts under `openspec/changes/s2-05-churn-model/`, `docs/adr/0011-churn-risk-model.md`, validation notebook `data/notebooks/validacao.ipynb`, and (at consolidation) `docs/changes/s2-05-churn-model.md`.
- **Dependencies:** Extends `data/requirements.txt` in the isolated Python 3.11+ data pipeline environment (`scikit-learn`, `scipy`) with zero new Node.js runtime packages.
