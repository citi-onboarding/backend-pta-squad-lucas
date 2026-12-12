## MODIFIED Requirements

### Requirement: Prioritized high- and medium-risk customer list with revenue and purchase context

The system SHALL list customers whose calculated churn risk band is `HIGH` or `MEDIUM` (excluding `LOW` and customers without a calculated risk), ordered from highest `probability` to lowest, and SHALL include for each entry the customer identity and segment, assigned seller portfolio, risk band, plain-language `mainReason`, `calculatedAt` timestamp (RN-20), most recent purchase date, 12-month revenue in integer cents (RN-17), and any outreach contact recorded since `calculatedAt`.

#### Scenario: High and medium risks ordered by probability with 12-month revenue and last purchase

- **WHEN** an authenticated `MANAGER` or `FINANCE` user requests `GET /api/v1/churn-risk` and stored churn risks include `HIGH`, `MEDIUM`, and `LOW` customers
- **THEN** the response answers `200` with only `HIGH` and `MEDIUM` customers ordered by `probability` descending, including each customer's `lastPurchaseDate`, deduplicated 12-month issued-receivable `revenue12mCents`, `mainReason`, `calculatedAt`, and top-level `calculatedAt`, `sellers`, and `segments`

#### Scenario: Filtering by seller portfolio and by customer segment

- **WHEN** an authenticated `MANAGER` or `FINANCE` user requests `GET /api/v1/churn-risk` with `sellerId` and/or `segment` query parameters
- **THEN** `items` contains only matching at-risk customers while `sellers` and `segments` continue listing the available filter options in the caller's scope

#### Scenario: Latest purchase follows the churn model order records

- **WHEN** an authorized user requests the risk list for a customer whose purchase records come from invoiced historical orders, ERP-issued titles, or approved or sent portal orders
- **THEN** `lastPurchaseDate` is the latest eligible purchase date, or `null` when there is no eligible purchase
- **AND** eligible portal orders take precedence for matching order numbers, followed by ERP-invoiced orders and then historical orders
- **AND** each order represented by ERP titles has the earliest issue date of its titles

#### Scenario: ERP installments identify a purchase after the last historical order

- **WHEN** the customer bought on September 14, 2026 in the historical records and a separate order with no matching portal order has ERP titles issued on October 12 and October 15, 2026
- **THEN** the risk list returns `lastPurchaseDate` as `2026-10-12`

#### Scenario: Invalid query parameters rejected

- **WHEN** a client calls `GET /api/v1/churn-risk` with a blank filter value or an unknown query parameter
- **THEN** the system answers `400` Problem Details
