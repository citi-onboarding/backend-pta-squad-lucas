## Purpose

Provide the commercial dashboard with monthly billed revenue and separate seller and order-item breakdowns for the selected month.

## ADDED Requirements

### Requirement: Continuous monthly revenue under RN-17

`GET /api/v1/dashboard/monthly-revenue` SHALL return `{ months: [{ month, totalCents }] }` in chronological order from January 2025 through the current month in `America/Recife`. Month keys SHALL use `YYYY-MM`. Totals SHALL be integer cents from titles issued in each calendar month through the current day. Before 2026-10-01 use non-reversed historical titles. From that date use ERP titles. For overlapping title numbers, retain the ERP title even when it belongs to a different month.

#### Scenario: Series includes empty months and stops in the current month

- **WHEN** a manager requests the series on 2026-12-09 in Recife and some months contain neither source
- **THEN** the response contains January 2025 through December 2026 in order, gives empty months zero, and excludes any titles after December 9

#### Scenario: September and October use the correct sources

- **WHEN** a September historical title reappears with the same title number in October ERP data, a separate valid title exists in September, and the sources also contain a reversed September title and a spreadsheet-only October title
- **THEN** September includes the separate valid historical title, October includes the ERP amount once, and neither the reversed nor the spreadsheet-only October title contributes

### Requirement: Selected month revenue by seller

`GET /api/v1/dashboard/monthly-revenue/:month` SHALL return `month`, `totalCents`, `bySeller`, and `categoryBreakdown`. `totalCents` SHALL match that month's entry in the series for the same underlying data. `bySeller` SHALL use the existing weekly seller grouping, including the ERP seller-name and `Sem carteira` fallbacks, with integer cents and percentage shares. The seller amounts SHALL add up to the selected month's total.

#### Scenario: Seller amounts reconcile with the monthly total

- **WHEN** a month includes titles associated with a registered seller, only an ERP seller name, and an unassigned customer
- **THEN** the same three seller groups as the weekly view appear and their amounts sum to the monthly total

### Requirement: Category amounts and coverage based on stored order items

`categoryBreakdown` SHALL contain `source` (`HISTORICAL_ORDER_ITEMS` or `PORTAL_ORDER_ITEMS`), `coverage` (`AVAILABLE`, `PARTIAL`, or `UNAVAILABLE`), and `items` (`[{ category, amountCents }]`). For months before the cutoff it SHALL group the stored line totals of historical invoiced orders by product category using the order date. From the cutoff it SHALL group the stored line subtotals of portal orders recorded in the month and confirmed by the ERP. The current month's category window SHALL also end on the current business day. An item with no category SHALL appear under `category: null`. Each eligible line SHALL contribute once even when the order has multiple titles. Coverage SHALL be `UNAVAILABLE` when eligible items are absent and `PARTIAL` when items exist but a billed order for the month cannot be matched to eligible items or a counted item lacks a category. Otherwise use `AVAILABLE`.

#### Scenario: Historical categories use invoiced orders

- **WHEN** September contains invoiced order items in two product categories and a cancelled item
- **THEN** the response groups the invoiced line amounts into those categories and excludes the cancelled item

#### Scenario: October category coverage is partial

- **WHEN** one October order confirmed by the ERP has stored items and two titles, another billed order lacks stored items, and a draft has stored items
- **THEN** the confirmed order's items contribute once, the draft contributes nothing, and category coverage is `PARTIAL`
- **AND** both billed orders still contribute to the title-based seller and monthly totals

#### Scenario: No eligible order items

- **WHEN** a month has billed revenue and no eligible order items
- **THEN** it returns the full title-based total and an empty category breakdown with `UNAVAILABLE` coverage

### Requirement: Monthly revenue authorization and month validation

Both routes SHALL allow only valid `MANAGER` and `FINANCE` sessions. They SHALL respond with `401` for requests without a valid session and `403` for other roles. The detail route SHALL respond with `400` for a malformed key or a month outside the series range. Errors SHALL use Problem Details, and both operations and their schemas SHALL be published in OpenAPI.

#### Scenario: Role matrix applies to both routes

- **WHEN** a manager, finance user, seller, administrator, and unauthenticated caller request each route with valid parameters
- **THEN** manager and finance receive `200`, seller and administrator receive `403`, and the unauthenticated caller receives `401`

#### Scenario: Month outside the accepted range

- **WHEN** an authorized user requests `2026-13`, `2024-12`, or a month after the current business month
- **THEN** the API responds with `400` Problem Details
