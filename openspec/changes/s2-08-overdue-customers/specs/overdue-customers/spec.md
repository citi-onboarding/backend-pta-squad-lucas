## Purpose

Defines observable behavior for listing customers who hold unpaid past-due receivables, ordered by longest delay, filtered by seller portfolio, and restricted to management and finance roles.

## ADDED Requirements

### Requirement: Overdue customer aggregation and prioritization

The system SHALL aggregate unpaid receivables whose due date is strictly before the current calendar day in `America/Recife` by customer, excluding paid receivables and receivables due today or in the future, and SHALL return overdue customers ordered from the largest `maxDaysLate` to the smallest, with monetary amounts in integer cents.

#### Scenario: Customers with overdue titles are grouped and ordered by longest delay

- **WHEN** a manager or finance user requests `/api/v1/overdue-customers` and the database has one customer with no overdue titles, one customer with a single overdue title, and one customer with two overdue titles including the oldest due date
- **THEN** the response returns `200` with only the two overdue customers, ordered with the customer holding the oldest overdue title first, reporting each customer's summed `overdueCents`, `maxDaysLate`, seller, and individual overdue receivables ordered from largest `daysLate` to smallest

#### Scenario: Paid receivables and not-yet-due receivables are excluded

- **WHEN** a customer has a past-due receivable that already has a payment date or an unpaid receivable whose due date is today or later
- **THEN** neither receivable contributes to `overdueCents`, `maxDaysLate`, or the overdue customer list

### Requirement: Seller portfolio filtering

The system SHALL allow filtering overdue customers by seller portfolio via an optional `sellerId` query parameter while returning the available overdue seller portfolios. A customer's portfolio SHALL be the seller of its `seller_id` link. A customer without a link SHALL be grouped under its stored ERP seller name, exactly as stored, without being attributed to any user; a customer with neither SHALL have no seller.

#### Scenario: Filtering by seller returns only that seller's overdue customers

- **WHEN** an authorized user requests `/api/v1/overdue-customers` with a `sellerId` matching one seller's portfolio
- **THEN** `items` contains only overdue customers assigned to that seller, ordered by `maxDaysLate` descending, while `sellers` continues to list all sellers who have overdue customers

#### Scenario: Unlinked customers are not attributed by name

- **WHEN** an overdue customer has no seller link and its ERP seller name differs only by surrounding spaces from a seller account's ERP seller name, or equals the ERP seller name of a non-seller account
- **THEN** the customer is listed under its stored ERP seller name as its own portfolio, not under that account

#### Scenario: Blank seller filter is rejected with validation error

- **WHEN** an authorized user requests `/api/v1/overdue-customers?sellerId=` with an empty or whitespace-only `sellerId`
- **THEN** the system responds with `400` Problem Details

### Requirement: Role-based access control for overdue customers

The system SHALL restrict `/api/v1/overdue-customers` exclusively to authenticated users holding the `MANAGER` or `FINANCE` role.

#### Scenario: Unauthenticated request is rejected

- **WHEN** an unauthenticated client requests `/api/v1/overdue-customers`
- **THEN** the system responds with `401` Problem Details

#### Scenario: Seller and administrator roles are forbidden

- **WHEN** an authenticated user with role `SELLER` or `ADMIN` requests `/api/v1/overdue-customers`
- **THEN** the system responds with `403` Problem Details

#### Scenario: Manager and finance roles are permitted

- **WHEN** an authenticated user with role `MANAGER` or `FINANCE` requests `/api/v1/overdue-customers`
- **THEN** the system responds with `200` and the overdue customers payload
