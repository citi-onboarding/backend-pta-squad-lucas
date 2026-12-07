## Purpose

Exposes weekly customer churn-risk assessments (`HIGH` and `MEDIUM`) ordered by probability with last-purchase and 12-month revenue context, portfolio and segment filtering, seller outreach contact registration and undo, and customer-card risk details (`RN-08`, `RN-17`, `RN-20`).

## ADDED Requirements

### Requirement: Prioritized high- and medium-risk customer list with revenue and purchase context

The system SHALL list customers whose calculated churn risk band is `HIGH` or `MEDIUM` (excluding `LOW` and customers without a calculated risk), ordered from highest `probability` to lowest, and SHALL include for each entry the customer identity and segment, assigned seller portfolio, risk band, plain-language `mainReason`, `calculatedAt` timestamp (`RN-20`), most recent purchase date, 12-month revenue in integer cents (`RN-17`), and any outreach contact recorded since `calculatedAt`.

#### Scenario: High and medium risks ordered by probability with 12-month revenue and last purchase

- **WHEN** an authenticated `MANAGER` or `FINANCE` user requests `GET /api/v1/churn-risk` and stored churn risks include `HIGH`, `MEDIUM`, and `LOW` customers
- **THEN** the response answers `200` with only `HIGH` and `MEDIUM` customers ordered by `probability` descending, including each customer's `lastPurchaseDate`, deduplicated 12-month issued-receivable `revenue12mCents`, `mainReason`, `calculatedAt`, and top-level `calculatedAt`, `sellers`, and `segments`

#### Scenario: Filtering by seller portfolio and by customer segment

- **WHEN** an authenticated `MANAGER` or `FINANCE` user requests `GET /api/v1/churn-risk` with `sellerId` and/or `segment` query parameters
- **THEN** `items` contains only matching at-risk customers while `sellers` and `segments` continue listing the available filter options in the caller's scope

#### Scenario: Latest purchase follows the churn model order records

- **WHEN** a customer has eligible historical or portal orders and a more recent receivable or ineligible order
- **THEN** `lastPurchaseDate` is the latest eligible order date after giving ERP orders precedence over matching historical order numbers, or `null` when there is no eligible order

#### Scenario: Invalid query parameters rejected

- **WHEN** a client calls `GET /api/v1/churn-risk` with a blank filter value or an unknown query parameter
- **THEN** the system answers `400` Problem Details

### Requirement: Portfolio scoping and role authorization on churn risk

The system SHALL allow `MANAGER` and `FINANCE` users to access high- and medium-risk customers across all portfolios, SHALL restrict `SELLER` users to high- and medium-risk customers in their own portfolio (`RN-08`, `US-028`), and SHALL refuse unauthenticated requests with `401` Problem Details (`WWW-Authenticate: Bearer`) and `ADMIN` sessions with `403` Problem Details.

#### Scenario: Seller sees only own portfolio

- **WHEN** an authenticated `SELLER` calls `GET /api/v1/churn-risk` (even if passing another seller's `sellerId`)
- **THEN** the system answers `200` with only matching `HIGH` and `MEDIUM` customers linked to that seller's `id`, and filter options never include another portfolio

#### Scenario: Seller contacts a medium-risk customer in their portfolio

- **WHEN** a seller records and undoes a contact for a `MEDIUM` customer in their portfolio
- **THEN** the system records the contact and user, and allows it to be undone

#### Scenario: Unauthenticated and administrator requests refused

- **WHEN** any churn-risk operation is called without a valid session or by a user with role `ADMIN`
- **THEN** unauthenticated requests answer `401` Problem Details with `WWW-Authenticate: Bearer` and `ADMIN` requests answer `403` Problem Details

### Requirement: Recording and undoing seller outreach contact

The system SHALL allow `MANAGER`, `FINANCE`, and in-scope `SELLER` users to record an outreach contact (`POST /api/v1/churn-risk/:customerCode/contacted`) with the current timestamp and authenticated user, and to undo an active outreach contact (`DELETE /api/v1/churn-risk/:customerCode/contacted`) for the current risk-calculation cycle. An ineligible or out-of-scope customer SHALL return `404` Problem Details.

#### Scenario: Recording and undoing contact within current calculation cycle

- **WHEN** an authorized user calls `POST /api/v1/churn-risk/:customerCode/contacted` for an in-scope `HIGH` or `MEDIUM` customer and later calls `DELETE /api/v1/churn-risk/:customerCode/contacted`
- **THEN** `POST` persists the contact and answers `200` with `contactedAt` and `recordedBy` (`id`, `name`), subsequent `GET /api/v1/churn-risk` includes that `contact`, and `DELETE` answers `204` after which `GET /api/v1/churn-risk` returns `contact: null`

#### Scenario: Contact is idempotent and starts fresh after recalculation

- **WHEN** the same customer is marked contacted twice in one cycle and is then recalculated
- **THEN** the second call returns the first contact's timestamp and recorder, and the new cycle starts without an active contact

#### Scenario: Seller cannot record or undo contact outside own portfolio

- **WHEN** an authenticated `SELLER` calls `POST` or `DELETE` on `/api/v1/churn-risk/:customerCode/contacted` for a customer belonging to another seller
- **THEN** the system answers `404` Problem Details and modifies no contact records

### Requirement: Customer card exposes calculated churn risk

The system SHALL include on `GET /api/v1/customers/:id` the customer's calculated churn risk (`band` of `HIGH`, `MEDIUM`, or `LOW`, `mainReason`, and `calculatedAt`) when present in `churn_risks`, or `null` when no churn risk has been calculated for that customer (`US-004`, `RN-20`).

#### Scenario: Customer card with calculated churn risk

- **WHEN** an authorized user requests `GET /api/v1/customers/:id` for an in-scope customer that has a stored `ChurnRisk` record
- **THEN** the `200` response includes `risk` with `band`, `mainReason`, and `calculatedAt`

#### Scenario: Customer card without calculated churn risk

- **WHEN** an authorized user requests `GET /api/v1/customers/:id` for an in-scope customer with no `ChurnRisk` record
- **THEN** the `200` response includes `risk: null`

### Requirement: Authorized purchase and portal order detail

The service SHALL provide the latest purchase date and portal order summaries for one high- or medium-risk customer under the existing portfolio guard. Portal order summaries SHALL include only that customer's portal orders and be ordered newest first.

#### Scenario: Manager opens the risk detail

- **WHEN** a manager requests an eligible customer's risk detail
- **THEN** the service returns the same latest purchase date as the risk list and the customer's portal order summaries, regardless of author

#### Scenario: Seller opens a risk detail and finance opens the same detail

- **WHEN** the portfolio seller requests the detail
- **THEN** only orders with that seller's effective authorship are included
- **AND** a seller from another portfolio receives 404
- **AND** finance receives the purchase date with a null order section
