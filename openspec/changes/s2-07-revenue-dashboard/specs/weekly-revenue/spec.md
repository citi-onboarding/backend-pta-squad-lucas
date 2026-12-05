## Purpose

Provides authenticated managers and finance users with weekly commercial revenue computed from issued receivables across historical spreadsheets and synchronized ERP records without duplication, including week-over-week variation and breakdowns by seller and state.

## ADDED Requirements

### Requirement: Unified weekly issued receivables without duplication

The system SHALL compute revenue for a calendar period as the sum in integer cents of issued receivables using synchronized ERP records from `2026-10-01` onward and non-reversed historical records before `2026-10-01`. Whenever the same receivable title number exists in both historical records and synchronized ERP records, the system MUST retain only the synchronized ERP record so that no title is ever counted twice.

#### Scenario: September week uses non-reversed historical receivables

- **WHEN** weekly revenue is requested for a Monday-through-Sunday week entirely before `2026-10-01` containing `PAID`, `OPEN`, `OVERDUE`, and `REVERSED` historical receivables
- **THEN** the response sums the `PAID`, `OPEN`, and `OVERDUE` historical receivables issued in that week and excludes `REVERSED` records

#### Scenario: October week uses synchronized ERP receivables

- **WHEN** weekly revenue is requested for a Monday-through-Sunday week on or after `2026-10-01` containing both synchronized ERP receivables and historical spreadsheet rows issued in October
- **THEN** the response sums only the synchronized ERP receivables issued in that week

#### Scenario: Week crossing 2026-10-01 combines both sources without double counting

- **WHEN** weekly revenue is requested for the week `2026-09-28` through `2026-10-04` and a receivable title appears in historical records before `2026-10-01` and also in synchronized ERP records
- **THEN** the response combines non-reversed historical receivables issued on `2026-09-28`..`2026-09-30` (excluding any title present in ERP) with synchronized ERP receivables issued on `2026-10-01`..`2026-10-04`, counting each title at most once

### Requirement: Monday-to-Sunday week selection and previous-week comparison

The system SHALL resolve any requested `weekStart` calendar date (or the current calendar day in `America/Recife` when `weekStart` is omitted) to its Monday-through-Sunday week, compare the selected week's total revenue in cents against the immediately preceding Monday-through-Sunday week, and reject malformed `weekStart` values with `400` Problem Details.

#### Scenario: Default current week in America/Recife

- **WHEN** a `MANAGER` or `FINANCE` user requests `GET /api/v1/dashboard/weekly-revenue` without `weekStart` while the clock in `America/Recife` is `2026-11-18` (Wednesday)
- **THEN** the system answers `200` for the Monday-through-Sunday week `2026-11-16` to `2026-11-22` compared against `2026-11-09` to `2026-11-15`

#### Scenario: Explicit week selection with positive or negative percentage change

- **WHEN** weekly revenue is requested with a valid `weekStart` date whose previous week has non-zero revenue
- **THEN** the response returns `totalCents`, `previousWeekCents`, and `changePct` equal to `((totalCents - previousWeekCents) / previousWeekCents) * 100`

#### Scenario: Previous week has zero revenue

- **WHEN** weekly revenue is requested for a week whose immediately preceding week has `previousWeekCents` equal to `0`
- **THEN** the response returns `previousWeekCents` as `0` and `changePct` as `null`

#### Scenario: Invalid weekStart query parameter

- **WHEN** a user requests `GET /api/v1/dashboard/weekly-revenue?weekStart=not-a-date` or passes an unknown query parameter
- **THEN** the system answers `400` Problem Details and performs no aggregation

### Requirement: Weekly revenue grouped by seller and by state

The system SHALL group the selected week's issued receivables by the customer's seller portfolio and by the customer's state (`UF`), linking historical receivables to customers by ERP customer code, and ordering both breakdowns from highest `revenueCents` to lowest with deterministic alphabetical tie-breaking and percentage share of `totalCents`.

#### Scenario: Breakdown by seller portfolio and unassigned fallback

- **WHEN** issued receivables in the selected week belong to customers linked to registered sellers, customers carrying only an unlinked ERP seller name, and customers with no seller assigned
- **THEN** `bySeller` groups linked customers under the seller's ID and name, unlinked customers with an ERP seller name under that exact name, and unassigned customers under `"Sem carteira"`, ordered by `revenueCents` descending with `sharePct` summing each seller's share of `totalCents`

#### Scenario: Breakdown by customer state

- **WHEN** issued receivables in the selected week belong to customers in multiple states (`PE`, `CE`, `BA`)
- **THEN** `byState` lists each state with its `revenueCents` and `sharePct` (`(revenueCents / totalCents) * 100`), ordered by `revenueCents` descending and state code ascending on ties

### Requirement: Weekly revenue access control and contract publication

The system SHALL allow `GET /api/v1/dashboard/weekly-revenue` only for valid sessions of users with role `MANAGER` or `FINANCE`, refusing unauthenticated requests with `401` Problem Details (`WWW-Authenticate: Bearer`) and `SELLER` or `ADMIN` sessions with `403` Problem Details, and SHALL document these security schemes and responses in the published OpenAPI description.

#### Scenario: Manager and finance access allowed

- **WHEN** a user with role `MANAGER` or `FINANCE` calls `GET /api/v1/dashboard/weekly-revenue` with a valid session
- **THEN** the system answers `200` with the validated weekly revenue payload

#### Scenario: Unauthenticated request refused

- **WHEN** `GET /api/v1/dashboard/weekly-revenue` is called without a valid session credential
- **THEN** the system answers `401` Problem Details with `WWW-Authenticate: Bearer`

#### Scenario: Seller and administrator roles forbidden

- **WHEN** a user with role `SELLER` or `ADMIN` calls `GET /api/v1/dashboard/weekly-revenue` with a valid session
- **THEN** the system answers `403` Problem Details

#### Scenario: OpenAPI contract documents endpoint and responses

- **WHEN** a client reads `/openapi.json`
- **THEN** `/api/v1/dashboard/weekly-revenue` declares Bearer and cookie authentication alongside `200`, `400`, `401`, and `403` schemas
