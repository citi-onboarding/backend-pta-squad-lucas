## 1. SDD

- [x] 1.1 Proposal, design and the `churn-feature-computation` delta spec.

## 2. Red

- [x] 2.1 Developer writes `TestSpreadsheetSnapshotAndPartialMonth` in `data/tests/test_churn_features.py`: snapshot title, ERP title after the snapshot, trailing windows of the current month, calendar windows of a closed month.
- [x] 2.2 Run them: the snapshot and trailing-window tests fail; the two guard tests already pass.

## 3. Green

- [x] 3.1 `spreadsheet_known_until` and the snapshot rule in `_count_overdue_receivables_at`, from 2026-10-01.
- [x] 3.2 Trailing windows in `_compute_customer_month_row` when the month is not over.
- [x] 3.3 Update the recency test of `fix-churn-erp-invoiced-orders`, whose expectation encoded the short window.
- [x] 3.4 Run the data tests until they pass.

## 4. Refactor

- [x] 4.1 Not applicable: two small, separate rules.

## 5. Consolidation

- [x] 5.1 Change summary and index.
- [x] 5.2 `pnpm verify`, `prettier --check`, `openspec validate --all --strict`.
- [ ] 5.3 After deploy, recalculate features and risks in production with the ERP sync on.
