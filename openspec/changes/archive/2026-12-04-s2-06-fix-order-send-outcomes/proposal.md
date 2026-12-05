## Why

The ERP adapter can accept an undocumented success status and permanently mark an order as sent. The portal needs a verified creation response before showing the final ERP number.

## What Changes

- Confirm a POST only on HTTP 201 with a valid response for the submitted order.
- Preserve the existing uncertain outcome and reconciliation path for undocumented success statuses.
- Scope: POST classification and regression coverage. Changes to retry limits, reconciliation and the ERP contract are out of scope.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `orders`: Make the documented success status explicit in the submission scenarios.

## Impact

The portal endpoint retains its existing response shapes. An undocumented ERP 2xx yields the existing uncertain outcome. No database migration or new dependency is needed. Credential handling, logging and security boundaries are unchanged. The order submission specification and change summary document the corrected behavior.
