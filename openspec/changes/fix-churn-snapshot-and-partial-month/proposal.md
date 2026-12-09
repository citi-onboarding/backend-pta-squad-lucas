## Why

After `fix-churn-erp-invoiced-orders`, most active customers still scored HIGH. Two
feature bugs pushed them there:

- The title spreadsheet is a snapshot (its latest date is 2026-11-05). The ERP sync
  only brings titles issued from 2026-10-01, so 519 titles left open in the
  spreadsheet never got a payment: they counted as overdue forever, 219 of them on
  2026-12-09 (overdue per customer, median 3 against 0 in September).
- The weekly run scores the current, unfinished month. Its "last 3 months" window
  started on the first day of month M-2, so on 2026-12-09 it held 70 days against
  92 for the prior window: every customer looked like buying less. The model was
  trained on closed months only.

## What Changes

- From 2026-10-01 (RN-17), after the latest date the title spreadsheet knows, a
  spreadsheet title it left unpaid no longer counts as overdue. ERP titles keep
  counting.
- For the current, unfinished month, the order windows are three trailing months
  ending on the calculation day and the three months before them. Closed months keep
  the calendar windows, so training and validation do not change.
- Non-goals: no change to the model, its thresholds or the stored contracts. The ERP
  shows fewer orders in November (93 against about 220 a month in the
  spreadsheets); the model reading that as risk is not changed here.

## Capabilities

### New Capabilities

<!-- None. -->

### Modified Capabilities

- `churn-feature-computation`: overdue titles after the spreadsheet snapshot, and
  the order windows of the unfinished month.

## Impact

- **API / database:** none.
- **Data:** features and risks must be recalculated once deployed. Simulation on
  local data, 2026-12-03: HIGH 65, MEDIUM 33, LOW 13 (before: HIGH 108, MEDIUM 3).
- **Documentation:** change summary.
