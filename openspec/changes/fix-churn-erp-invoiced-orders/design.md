## Context

`unify_invoiced_orders` merged spreadsheet items and portal orders keyed by
`ORD:<order number>`. ERP orders are not synchronized; ERP titles are, each with
the ERP order it bills.

## Goals / Non-Goals

**Goals:** count ERP purchases since October without double counting.

**Non-Goals:** retraining policy, thresholds, or the overdue feature.

## Decisions

### D1: Group ERP titles by order number into one purchase

- **Choice:** `(order number, customer code)` → one `UnifiedOrder` keyed
  `ORD:<n>`, date = first `issued_at`, total = sum of `amount_cents`. Inserted after
  the spreadsheet orders (ERP precedence, RN-09) and before portal orders, which keep
  their own values for the same number.
- **Rejected:** one purchase per title, which would count every installment as an
  order.

## Risks / Trade-offs

- **ERP overdue titles are far more frequent than in the spreadsheets** (median 2
  per customer in December against 0 in September), and the model trained up to
  2026-03 weighs overdue titles heavily, so most active customers score HIGH. That
  is a calibration question outside this fix.
