## Why

Managers need to build orders directly for any active customer and resume drafts already being built. A manager-created order can be saved before a seller is assigned.

## What Changes

- Allow managers to create, list, reopen and edit drafts and search the active catalog. Seller access stays scoped to the seller's own drafts and current portfolio.
- Save a manager-created draft with no assigned seller and preserve the creator identity for retry-safe creation.
- **BREAKING** for clients that assume a UUID: draft detail and item-save responses may return `sellerId: null`. Existing routes and request bodies remain stable.
- Leave seller assignment, credit enforcement and ERP submission to their respective changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `orders`: Manager access, draft creation without a seller and actor-specific replay.
- `order-state-storage`: Optional seller assignment with existing customer and seller reference integrity.

## Impact

Update order route authorization, persistence, response validation and generated OpenAPI. Add a forward migration for nullable seller assignment and creator identity. Use the existing Problem Details and logging paths. Coordinate the nullable response field with the web builder and the credit and send features.
