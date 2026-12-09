---
change_id: fix-churn-erp-invoiced-orders
date: 2026-12-09
status: in-progress
owners: [Lucas Cavalcanti]
tags: [churn, erp, data-pipeline]
related_adrs: [ADR-0014, ADR-0006]
openspec_change: openspec/changes/fix-churn-erp-invoiced-orders/
---

# Count ERP-invoiced orders in the churn features

## Objective

Stop every customer from looking idle since the spreadsheets ended: purchases
invoiced in the ERP since October 2026 now count for recency, order counts and
revenue.

## Change made

- `ReceivableInput.order_number` holds `receivables.erp_order_number` for ERP
  titles.
- `unify_invoiced_orders` groups ERP titles by order into one purchase (first issue
  date, sum of amounts), keyed by the order number like the other sources.

## Resulting behavior

- A customer who bought in the ERP in November has a recency counted from that
  purchase, not from the last spreadsheet order.
- Installments of one ERP order are one purchase; an order in both sources counts
  once with the ERP values.

## Impact

No API or schema change. Production must recalculate the features and the risks
after the deploy. Read-only simulation on production data, 2026-12-09: 110 active
customers (median 20 days since the last order, against 79 before); bands HIGH 97,
MEDIUM 13, LOW 0. At a 2026-09-30 cutoff the same model gives HIGH 30, MEDIUM 31,
LOW 48: the ERP titles carry many more overdue titles than the spreadsheets, which
the model weighs heavily (see Implementation notes).

## Validations executed

- `pytest` on the CI data set: the 3 new tests failed first, then 149 passed.
- `pnpm verify` and `openspec validate --all --strict`: see the pull request.

## Related artifacts

- OpenSpec change: `openspec/changes/fix-churn-erp-invoiced-orders/`
- [ADR-0014](../adr/0014-churn-risk-model.md)

## Usage

Not applicable: the weekly recalculation (or a manual `churn_features` then
`churn_model` run) picks it up.

## Implementation notes

- The band thresholds are calibrated on data up to 2026-03, before the ERP. With
  ERP overdue titles, most active customers score HIGH; recalibrating or reviewing
  the overdue feature is a follow-up for the model owners.
