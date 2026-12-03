---
title: ADR-0008
status: proposed
date: 2026-12-02
owners: [João]
tags: [authorization, customers, sellers, erp-sync, transactions]
supersedes: null
superseded_by: null
---

# 0008: Reconcile customer portfolio authorization in one transaction

## Context

Seller-scoped screens and order rules (RN-08) must know which customers belong
to which seller. The customer already carries the seller text exactly as the ERP
sends it, and `customers.seller_id` references `users.id`. Registering a seller
account and synchronizing customers both affect the expected link.

Whoever reads `seller_id` later treats it as access control. A wrong link gives a
seller another seller's customers, so the rule has to be strict and shared. The
two write paths can overlap in time. The sync can reconcile before the seller
account commits, while the registration reconciles before the imported customer
commits. Both can succeed and leave the customer unlinked.

The sync also compares ERP fields with the stored snapshot and used to write
nothing when no field changed. That would never repair a link whose account was
created later.

## Decision

- A customer belongs to the local user with role `SELLER` whose non-blank ERP
  seller name matches the customer's stored text exactly, including case,
  accents and surrounding spaces. Without a match, the link is empty. The ERP
  seller name stays on the customer.
- Seller-scoped consumers allow portfolio access when `seller_id` equals the
  authenticated seller's ID. The writers repair or clear stale links during
  reconciliation.
- One shared database module, `src/shared/database/customer-portfolio.ts`, owns
  the match rule and the reconciliation. Neither feature module imports the
  other.
- Seller registration creates the account, its invitation and the links of that
  name in one transaction. The sync reconciles all stored customers in its
  existing write transaction after the ERP data has been read and validated, and
  it does so even when no ERP field changed. The ERP records-changed counter
  keeps counting only ERP record changes.
- Both paths take the same transaction-scoped PostgreSQL advisory lock before
  their writes, so they run one at a time. The ERP requests finish before the
  lock is requested.
- Seller registration bounds lock acquisition to two seconds, within the web
  client's ten-second request budget. If the wait expires, registration rolls
  back and reports a retryable `503`. Once the lock is acquired, PostgreSQL's
  previous lock timeout applies to the remaining registration statements.
- Reconciliation only writes the links that differ and also clears links that no
  longer match.

Future changes that alter how the seller name is matched, or that add another
writer of `seller_id`, must use this module and this lock or supersede this
record.

## Consequences

### Positive

- One rule decides portfolio ownership for registration and sync, so access
  data cannot diverge between the two.
- Exact matching never grants access by approximation. A customer whose seller
  has no account is visible to no seller.
- Links are repaired on any sync, so the first successful sync after deployment
  fills customers imported earlier, without a data migration, and later
  transfers are followed.
- Registration and sync can overlap in either order and still converge on the
  same portfolio. PostgreSQL concurrency tests detect removal of the lock.
- A database write failure rolls back the changes from the affected operation.

### Negative

- A short overlap can complete with both operations committed. A longer sync
  write may require the administrator to resubmit the registration after the
  `503`. The sync keeps its existing transaction budget.
- Every sync runs one more statement, also on runs with no ERP change.
- A spelling difference in the ERP, even a trailing space, leaves the customer
  unassigned until an administrator registers the exact name. This is deliberate,
  and administrators choose from the synchronized names.
- Any new writer of `seller_id` has to take the lock, and the lock key is a
  single global constant.
- Customers imported before deployment stay unassigned until the first
  successful sync runs.

## Alternatives considered

### Approximate or normalized name matching

Ignoring case, accents or surrounding spaces would link more customers
automatically. It could also give the wrong seller access to a customer when two
people have similar names.

### Link only the customers changed by the ERP in a sync

This is the cheapest option, because the sync already knows its change set. It
misses customers that were imported earlier and whose seller account came later
or changed, so existing links would never be filled or repaired.

### One-time backfill only

A migration or script could fill the links once. It leaves every later transfer
and every registration after the backfill unhandled, and it needs its own
execution step in each environment.

### Ordinary row locks instead of an advisory lock

Row locks cover existing rows. The race also involves customers that a
concurrent sync is still inserting.

### Longer registration transaction timeout

A longer transaction timeout could outlive the web request and commit an
account after the administrator sees a timeout. Bounding lock acquisition
lets registration return a definite, retryable result during contention.

## References

- [Change summary](../changes/link-customer-seller-portfolio.md)
- [Bounded seller registration wait](../changes/bound-seller-registration-wait.md)
- [Archived OpenSpec change](../../openspec/changes/archive/2026-12-02-link-customer-seller-portfolio/proposal.md)
- [ERP synchronization strategy and run results](0003-erp-sync-strategy.md)
- [Invitation-based account activation](0005-invitation-based-account-activation.md)
