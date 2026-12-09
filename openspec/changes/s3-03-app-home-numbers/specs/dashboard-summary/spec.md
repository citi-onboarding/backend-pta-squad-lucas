# Capability: dashboard-summary

## ADDED Requirements

### Requirement: Manager-only access to the dashboard summary

The system MUST restrict `GET /api/v1/dashboard/summary` to authenticated users with the `MANAGER` role.

#### Scenario: Unauthenticated request is rejected

- **WHEN** an unauthenticated client sends `GET /api/v1/dashboard/summary`
- **THEN** the response status MUST be `401`
- **AND** the response body MUST be an RFC 9457 Problem Details payload.

#### Scenario: Non-manager roles are forbidden

- **WHEN** an authenticated user with role `FINANCE`, `SELLER`, or `ADMIN` sends `GET /api/v1/dashboard/summary`
- **THEN** the response status MUST be `403`
- **AND** the response body MUST be an RFC 9457 Problem Details payload.

#### Scenario: Manager retrieves the dashboard summary

- **WHEN** an authenticated user with role `MANAGER` sends `GET /api/v1/dashboard/summary`
- **THEN** the response status MUST be `200`
- **AND** the response body MUST contain `revenue`, `overdue`, and `churnRisk` sections with integer monetary values in cents.

### Requirement: Current-week revenue summary and seller breakdown

The `revenue` section of `GET /api/v1/dashboard/summary` MUST report the current commercial week (Monday to Sunday in `America/Recife`) uniting historical and ERP receivables without duplication, compared against the immediately preceding week, together with the per-seller breakdown ordered by descending revenue.

#### Scenario: Revenue and previous-week comparison are computed without duplication

- **WHEN** the current week has ERP receivables and historical receivables sharing a title ID plus distinct titles, and the previous week has positive revenue
- **THEN** `revenue.totalCents` MUST equal the deduplicated current-week total in cents
- **AND** `revenue.previousWeekCents` MUST equal the deduplicated previous-week total in cents
- **AND** `revenue.changePct` MUST equal `((totalCents - previousWeekCents) / previousWeekCents) * 100`
- **AND** `revenue.bySeller` MUST list sellers ordered by descending `revenueCents`.

#### Scenario: Previous week has zero revenue

- **WHEN** the previous week has zero total revenue
- **THEN** `revenue.previousWeekCents` MUST be `0`
- **AND** `revenue.changePct` MUST be `null`.

### Requirement: Overdue customer summary

The `overdue` section of `GET /api/v1/dashboard/summary` MUST report the count of distinct customers with at least one overdue unpaid receivable and the sum of overdue unpaid receivable amounts in cents, evaluated against the current `America/Recife` calendar day.

#### Scenario: Only unpaid receivables strictly past due are counted

- **WHEN** there are unpaid receivables with due dates before today (including multiple receivables for the same customer), unpaid receivables due today or in the future, and paid receivables with past due dates
- **THEN** `overdue.customerCount` MUST equal the number of distinct customers having at least one unpaid receivable with `dueDate` strictly before today's `America/Recife` calendar day
- **AND** `overdue.totalOverdueCents` MUST equal the sum of `amountCents` across those overdue unpaid receivables only.

#### Scenario: No overdue receivables exist

- **WHEN** no unpaid receivable is strictly past due
- **THEN** `overdue.customerCount` MUST be `0`
- **AND** `overdue.totalOverdueCents` MUST be `0`.

### Requirement: Churn risk band counts

The `churnRisk` section of `GET /api/v1/dashboard/summary` MUST report the counts of persisted churn-risk assessments in the `HIGH` and `MEDIUM` bands, counting only assessments whose customer code belongs to a portal customer, the same scope as the churn-risk list.

#### Scenario: High and medium risk counts exclude low risk

- **WHEN** persisted churn-risk assessments contain `HIGH`, `MEDIUM`, and `LOW` bands
- **THEN** `churnRisk.highCount` MUST equal the count of `HIGH` assessments
- **AND** `churnRisk.mediumCount` MUST equal the count of `MEDIUM` assessments.

#### Scenario: Assessments without a portal customer are not counted

- **WHEN** a persisted churn-risk assessment has a customer code that matches no portal customer
- **THEN** that assessment MUST NOT be counted in `churnRisk.highCount` or `churnRisk.mediumCount`.

#### Scenario: No churn-risk assessments exist

- **WHEN** no churn-risk assessments are stored
- **THEN** `churnRisk.highCount` MUST be `0`
- **AND** `churnRisk.mediumCount` MUST be `0`.
