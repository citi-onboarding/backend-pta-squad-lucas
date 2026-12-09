## Context

`_count_overdue_receivables_at` counted any title unpaid on the day. Spreadsheet
titles have no later updates; the ERP holds titles issued from 2026-10-01 only.
`_compute_customer_month_row` used calendar windows (M-2..M and M-5..M-3) whatever
the calculation day.

## Goals / Non-Goals

**Goals:** features of the current month comparable with the closed months the
model learned from; no title counted as overdue only because its source stopped
being updated.

**Non-Goals:** retraining, thresholds, or the ERP order volume.

## Decisions

### D1: The spreadsheet knows titles until its latest date

- **Choice:** `known_until` = latest issue or payment date among the spreadsheet
  titles. A spreadsheet title unpaid on `known_until` stops counting once the day is
  after `known_until` and on or after 2026-10-01.
- **Why the 2026-10-01 bound:** before the ERP holds the titles, the spreadsheet is
  the only source, and inferring a snapshot from a small or old set of titles would
  hide real overdue titles in the training months.
- **Rejected:** a fixed snapshot date in code, which breaks with a new export.

### D2: Trailing windows for the unfinished month

- **Choice:** when the calculation day is before the month's end, `last 3 months` is
  `(day - 3 months, day]` and `prior 3 months` is `(day - 6 months, day - 3 months]`,
  with the day clamped to the month's length. At a month's end the calendar windows
  stay exactly as before.
- **Rejected:** scoring only the last closed month, which would leave recency up to
  a month old in a weekly run.

## Risks / Trade-offs

- **The ERP order volume drop is real data**, not fixed here: November has 93 ERP
  orders against about 220 a month before, so many customers still score HIGH.
- **A stalled ERP sync looks like customers who stopped buying**: with the sync off,
  recency grows and orders stop arriving. Run the recalculation with the sync on.
