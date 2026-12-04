## Why

Seller registration can fail with an unexpected server error when ERP synchronization holds the shared portfolio lock. The administrator needs a prompt, retryable response when the registration cannot proceed, with a clear guarantee that the attempt did not create an account or invitation.

## What Changes

- Bound how long seller registration waits for the shared portfolio lock. A short overlap can still finish with the existing registration and invitation response.
- Return a retryable Problem Details response from seller registration when that wait expires, with no account, invitation, or portfolio change from the attempt.
- Keep the ERP synchronization contract and the exact seller-name match. The existing registration UI already handles server failures and allows the administrator to submit again.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `customer-portfolio`: Define the outcome of seller registration during short or sustained synchronization contention.

## Impact

- Adds documented HTTP `503` behavior to `POST /api/v1/users`. Existing successful registration and uniqueness conflict payloads remain compatible.
- Uses the existing PostgreSQL transactions and advisory lock without a schema migration or a new dependency.
- Retains atomic account, invitation, and portfolio writes. Expected contention uses the normal safe Problem Details response and must not disclose database diagnostics or registration details.
- Update the generated OpenAPI contract and record the lock-wait policy with the portfolio documentation.
