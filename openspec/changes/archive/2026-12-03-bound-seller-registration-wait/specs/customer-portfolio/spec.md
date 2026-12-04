## MODIFIED Requirements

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
