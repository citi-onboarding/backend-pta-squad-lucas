## Why

The portal stores the ERP seller name but does not yet resolve it to the local seller ID. Customer search and order building need the stored portfolio to enforce RN-08 for real synchronized customers.

## What Changes

- Assign already imported customers to a matching seller when an administrator registers that seller.
- Reconcile the stored portfolio after each synchronization that applies ERP data, including a run with zero ERP field changes. This fills existing links and removes stale ones when the ERP seller changes.
- Keep customers without a matching seller in the database with an empty portfolio link.
- Keep customer search, order building and user-facing portfolio reports in their respective changes.

## Capabilities

### New Capabilities

- `customer-portfolio`: Reconcile synchronized customers with local seller accounts at registration and ERP synchronization.

### Modified Capabilities

- `erp-sync`: Specify that the existing records-changed counter measures synchronized ERP record changes. Derived portfolio reconciliation can run when that count is zero.

## Impact

- Backend ERP synchronization, user administration and shared database persistence. The existing customer foreign key and user ERP name are sufficient for the change.
- The registration and synchronization APIs retain their existing payloads and authentication requirements. Sync summaries keep their existing ERP counters and safe failure details.
- Portfolio access relies on exact ERP seller identity. An unresolved or stale link must never grant another seller access.
- Update the change summary and record the shared portfolio invariant in an ADR during consolidation.
