---
change_id: fix-churn-snapshot-and-partial-month
date: 2026-12-09
status: in-progress
owners: [Lucas Cavalcanti]
tags: [churn, data-pipeline, erp]
related_adrs: [ADR-0014, ADR-0006]
openspec_change: openspec/changes/fix-churn-snapshot-and-partial-month/
---

# Churn features: spreadsheet snapshot and the unfinished month

## Objective

Remove two feature bugs that made most active customers score HIGH once the ERP
replaced the spreadsheets.

## Change made

- `spreadsheet_known_until` finds the latest date the title spreadsheet knows;
  from 2026-10-01 a spreadsheet title unpaid on that date stops counting as overdue
  after it (`ERP_TITLES_FROM`, `_count_overdue_receivables_at`).
- `_compute_customer_month_row` uses three trailing months (and the three before
  them) when the month is not over; closed months keep the calendar windows.

## Resulting behavior

- Titles the spreadsheet left open no longer pile up as overdue after it stopped.
- A weekly run in the middle of a month compares windows of the same length.
- Simulation on local data (ERP synced until 2026-12-03), bands on 2026-12-03:
  HIGH 65, MEDIUM 33, LOW 13 (before both fixes: HIGH 108, MEDIUM 3). Closed months
  are unchanged: 2026-09-30 gives HIGH 30, MEDIUM 31, LOW 48 as before.

## Impact

No API or schema change. Production must recalculate the features and risks, with
the ERP sync on. The model and its thresholds are unchanged: the ERP shows 93 orders
in November against about 220 a month before (almost every spreadsheet order has a
title, so titles stand for orders well), and the model reads that drop as risk.

## Validations executed

- `pytest` on the CI data set: the snapshot and trailing-window tests failed first,
  then 153 passed.
- `pnpm verify` and `openspec validate --all --strict`: see the pull request.

## Related artifacts

- OpenSpec change: `openspec/changes/fix-churn-snapshot-and-partial-month/`
- Previous fix: [`fix-churn-erp-invoiced-orders`](fix-churn-erp-invoiced-orders.md)
- [ADR-0014](../adr/0014-churn-risk-model.md)

## Usage

Not applicable: the weekly recalculation, or a manual `churn_features` then
`churn_model` run, picks it up.

## Implementation notes

- With the ERP sync off, recency grows and no order arrives, which looks like
  customers who stopped buying. Recalculate with the sync on.
