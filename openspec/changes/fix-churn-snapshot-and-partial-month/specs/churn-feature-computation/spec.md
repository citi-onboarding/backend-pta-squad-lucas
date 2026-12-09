## ADDED Requirements

### Requirement: Spreadsheet titles count as overdue only while the spreadsheet is current

From 2026-10-01, when the ERP holds the titles (RN-17), a title that exists only in
the historical spreadsheet and is unpaid on the latest date the spreadsheet knows
(its latest issue or payment date) SHALL NOT count in `overdueReceivables` for any
day after that date. ERP titles SHALL keep counting while unpaid and past due.

#### Scenario: A title open in the spreadsheet stops counting after the snapshot

- **WHEN** the spreadsheet's latest date is 2026-11-05 and it holds a title due on 2026-11-01 with no payment
- **THEN** that title does not count in the `overdueReceivables` of November or December 2026

#### Scenario: An ERP title unpaid after the snapshot still counts

- **WHEN** an ERP title due on 2026-11-01 is still unpaid on 2026-12-31
- **THEN** it counts in December 2026's `overdueReceivables`

### Requirement: The unfinished month uses trailing windows

When a row's month is not over on the calculation day, `ordersLast3m` and
`revenueLast3mCents` SHALL cover the three months ending on the calculation day,
and `revenuePrev3mCents` the three months before them. A closed month SHALL keep the
calendar windows `M-2..M` and `M-5..M-3`.

#### Scenario: The current month counts three full trailing months

- **WHEN** the calculation day is 2026-12-09 and a customer has orders on 2026-06-20, 2026-09-15 and 2026-11-20
- **THEN** December 2026 has `ordersLast3m` 2 (2026-09-15 and 2026-11-20) and `revenuePrev3mCents` holds the 2026-06-20 order

#### Scenario: A closed month keeps the calendar windows

- **WHEN** a customer has orders on 2026-08-31 and 2026-09-01 and November 2026 is over
- **THEN** November 2026 counts the 2026-09-01 order in `ordersLast3m` and the 2026-08-31 order in `revenuePrev3mCents`
