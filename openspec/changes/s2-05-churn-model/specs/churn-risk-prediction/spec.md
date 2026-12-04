## Purpose

Defines how DistriLux predicts 90-day forward churn risk for active customers out-of-time, benchmarks advance-warning detection against the simple recency rule, assigns risk bands and plain-Portuguese primary reasons, and refreshes stored risk assessments weekly without duplication.

## ADDED Requirements

### Requirement: Out-of-time model training and baseline validation without temporal leakage

The system SHALL train churn risk prediction strictly on active customer snapshots (`daysSinceLastOrder` present and below 90) up to and including `2026-03` without date shuffling, calibrate decision thresholds exclusively within the training period, and evaluate advance churn detection on subsequent labeled months (`2026-04` onward) alongside the simple baseline rule (`daysSinceLastOrder > 60`).

#### Scenario: Training excludes future, unlabeled, pre-first-order, and already-lost snapshots

- **WHEN** the churn risk model training runs over monthly customer feature records spanning `2025-01` through `2026-09`
- **THEN** only active snapshots on or before `2026-03` with non-empty `churned90d` and `daysSinceLastOrder < 90` participate in fitting model parameters and decision thresholds, while post-`2026-03` rows, pre-first-order rows, and already-lost rows (`daysSinceLastOrder >= 90`) are excluded from training

#### Scenario: Out-of-time validation reports thirty-day advance detection against the sixty-day rule

- **WHEN** out-of-time validation runs on active labeled snapshots strictly after `2026-03`
- **THEN** the validation report outputs both overall churn recall and 30-day advance churn recall (evaluated on snapshots with `daysSinceLastOrder <= 60` that subsequently churn within 90 days) for the predictive model side-by-side against the `daysSinceLastOrder > 60` baseline rule

### Requirement: Active-customer churn risk band classification and plain-Portuguese explanation

For every customer who is active in their latest available feature snapshot (`daysSinceLastOrder` present and strictly below 90), the system SHALL compute a 90-day churn probability in `[0.0, 1.0]`, classify the customer into `HIGH`, `MEDIUM`, or `LOW` risk (`RN-18`, `RN-20`), and attach a non-empty plain-Portuguese `mainReason` describing the strongest behavioral risk driver together with the calculation timestamp (`calculatedAt`).

#### Scenario: Active customer with sharp purchasing drop receives band, Portuguese reason, and timestamp

- **WHEN** churn risk scoring runs for an active customer whose latest snapshot shows a substantial drop in recent three-month revenue relative to the prior three months
- **THEN** the stored risk assessment records a probability in `[0.0, 1.0]`, one of the bands `HIGH`, `MEDIUM`, or `LOW`, a non-empty plain-Portuguese `mainReason` reflecting the customer's concrete behavioral signal (such as percentage purchase decline, days without ordering, low three-month order count, or overdue receivables), and a `calculatedAt` timestamp

#### Scenario: Pre-first-order or already-lost customers are not scored as active churn risk

- **WHEN** a customer's latest available snapshot has an empty `daysSinceLastOrder` or `daysSinceLastOrder >= 90`
- **THEN** that customer is excluded from active churn risk scoring, and any stale active-risk row previously stored for a customer who has since crossed 90 days without ordering is removed during recalculation

### Requirement: Idempotent single-row storage per active customer and weekly recalculation

The system SHALL store at most one current churn risk assessment per active customer uniquely identified by `customerCode`, updating existing records in place on weekly or manual recalculations without creating duplicate rows and refreshing `calculatedAt` on every run (`RN-20`).

#### Scenario: Repeated recalculation updates in place without duplicating customer rows

- **WHEN** the churn risk calculation runs twice sequentially against the same database state
- **THEN** each active customer still has exactly one stored churn risk record, with identical risk band and `mainReason` and an updated `calculatedAt` timestamp from the latest run

#### Scenario: Calculation time is stored as the same instant whatever the database time zone

- **WHEN** the churn risk calculation stores its assessments in a database whose session time zone is not UTC
- **THEN** each stored `calculatedAt` is the UTC instant of the calculation, so it reads back as the same moment the calculation ran

#### Scenario: Duplicate customer risk insert is rejected at storage level

- **WHEN** a second churn risk record is inserted directly with a `customerCode` that already exists in storage
- **THEN** the duplicate insert is rejected

#### Scenario: Automated weekly schedule recalculates active customer risk assessments

- **WHEN** the weekly recalculation schedule triggers
- **THEN** all active customers have their risk probability, band, `mainReason`, and `calculatedAt` recalculated from the latest feature snapshots without manual intervention

#### Scenario: Weekly recalculation without a database connection fails visibly

- **WHEN** the weekly recalculation is triggered and no database connection is configured
- **THEN** the run fails with an error stating that the database connection is required, and no stored churn risk assessment is created, changed, or removed
