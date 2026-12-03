# Customer Portfolio Specification

## Purpose

Keep the portal's customer portfolio aligned with ERP seller names so authorized seller views can use the local seller ID.

## Requirements

### Requirement: Portfolio assignment follows the exact ERP seller name

The system SHALL link a customer to the local user with role `SELLER` and the exact same non-blank ERP seller name, preserving case, accents and surrounding spaces when matching. If there is no such user, the customer SHALL remain stored without a seller link. The source ERP seller name SHALL be retained.

#### Scenario: Use the exact stored name

- **WHEN** a portfolio reconciliation sees a customer whose ERP seller name ends in a space and a seller account carries that exact name
- **THEN** the customer is linked to that account

#### Scenario: Keep unmatched customers outside every seller portfolio

- **WHEN** the customer has a missing or blank ERP seller name, or no seller account has the exact matching name
- **THEN** the customer remains stored without a seller link and its ERP seller name is preserved

### Requirement: A newly registered seller receives existing customers

When an administrator successfully registers a seller, the system SHALL link the matching stored customers before reporting success. The account, invitation and customer links SHALL be committed together. When a concurrent portfolio operation prevents seller registration from proceeding within the bounded wait, `POST /api/v1/users` SHALL return `503` with an `application/problem+json` response indicating temporary portfolio contention and that the administrator can retry. The attempt SHALL leave the account, invitation, and customer links as they were.

#### Scenario: Register the seller after importing customers

- **WHEN** an administrator registers a seller for a name carried by two imported customers
- **THEN** the registration succeeds with its existing invitation response and both customers link to the new seller before the invitation is accepted

#### Scenario: Registration fails without modifying the portfolio

- **WHEN** registration conflicts with an existing user or the system cannot finish saving its portfolio links
- **THEN** it reports the existing conflict or failure response and no account, invitation or portfolio change from the attempt is persisted

#### Scenario: Registration proceeds after a short wait

- **WHEN** synchronization finishes applying its changes within the registration wait budget
- **THEN** registration returns `201` with its normal invitation and assigns the matching customers, including those just imported

#### Scenario: Registration can be retried after sustained contention

- **WHEN** synchronization still prevents registration from proceeding at the end of the wait budget
- **THEN** registration returns a retryable `503` Problem Details response within the web client's 10-second request budget, persists no account, invitation, or portfolio change from the attempt, and a later submission can succeed after synchronization finishes

### Requirement: ERP synchronization reconciles the portfolio

A sync that successfully applies its validated ERP data SHALL also reconcile the links of stored customers using the latest valid seller names. This SHALL include previously stored customers even when their ERP fields did not change. Repeating a sync with the same data and current links SHALL leave the portfolio as it was. If a sync fails, both the previous ERP copy and previous links SHALL be preserved.

#### Scenario: Fill an existing link during an unchanged ERP sync

- **WHEN** a previously imported customer has a matching seller account but no link and the ERP returns the same data
- **THEN** the sync links that customer, and another identical sync leaves the link unchanged

#### Scenario: Update a customer transferred by the ERP

- **WHEN** the ERP supplies a different seller name for a customer and that seller already has a portal account
- **THEN** the customer is linked only to the new seller

#### Scenario: Remove the prior link when a transfer is unresolved

- **WHEN** the ERP supplies a seller name that has no exact account match for a customer that previously had a different seller
- **THEN** the previous link is cleared and the new name is stored for future reconciliation

#### Scenario: Preserve last valid links on a failed sync

- **WHEN** a sync fails while reading the ERP or while applying its updates
- **THEN** previously stored customer fields and links remain unchanged

#### Scenario: Registration overlaps a synchronization

- **WHEN** synchronization and seller registration overlap and both complete successfully with the same ERP seller name
- **THEN** the final stored customer with that name links to the registered seller
