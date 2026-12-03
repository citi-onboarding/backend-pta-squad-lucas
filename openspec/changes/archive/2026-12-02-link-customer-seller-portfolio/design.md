## Context

`customers.seller_id` already references `users.id`. `User.erpSellerName` is unique and the admin registration flow already selects the exact synchronized name. ERP sync compares incoming ERP fields against the stored snapshot and currently skips database writes when the derived change set is empty.

## Goals / Non-Goals

**Goals:** Establish one portfolio match rule for registration and sync. Keep authorization data current and make the initial reconciliation safe to rerun.

**Non-Goals:** User-facing portfolio lists and order authorization belong to their consuming changes. Existing ERP records remain the source for seller names, and the admin API remains the source for provisioning seller accounts.

## Decisions

### Match by exact ERP identity

Use the existing seller name carried by the customer and match only a `SELLER` account with the same non-blank name. Preserve the original identifier. Approximate matching could give the wrong seller access. An unmapped customer has a null seller ID and retains the original ERP value for future registration.

### Update the portfolio in both transactions

Share the matching and persistence logic under `src/shared/database` so neither feature imports the other. Register the seller, create the invitation and link the matching stored customers in one transaction. During sync, after the ERP reads and validation complete, apply upstream changes and reconcile stored links in the existing write transaction. Call that path when the ERP change set is empty so existing links can be repaired. Leave the records-changed counter scoped to upstream ERP fields.

Reconcile registrations for the one registered name and syncs against the complete stored customer set using set-based updates. Update only links whose target ID changes, including when it becomes null. Using only the changed ERP rows would miss already imported customers with correct names and missing or stale links. A one-time backfill alone would leave subsequent transfers unhandled.

### Serialize overlapping portfolio writes

Use one transaction-scoped PostgreSQL advisory lock for the portfolio write paths, acquired before seller registration writes or synchronization applies database changes. ERP network requests finish before the lock is acquired. This prevents an import from reconciling against an uncommitted seller while registration misses the uncommitted customer. Ordinary row locks alone cannot lock a customer that has yet to be inserted. Validate both interleavings using PostgreSQL integration tests.

## Risks / Trade-offs

- A sync adds a reconciliation query, including on runs with no changes from the ERP. Use set-based operations that skip current links and verify result counters and repeatability.
- The lock serializes seller registration with the sync write transaction. Keep ERP requests outside the lock and retain the existing transaction timeout and safe error response.
- A name the ERP changes without a corresponding portal account leaves the customer temporarily outside seller views. This protects access while administrators register the matching seller.

## Migration Plan

Use the existing columns and index. After deploying the change, the first successful manual or scheduled sync populates links for previously imported customers. A rollback stops reconciliation and leaves persisted links available. Roll back consuming seller views with the reconciler if keeping those views live would make their access data stale. Record the authorization invariant and transaction boundary in an ADR during consolidation.
