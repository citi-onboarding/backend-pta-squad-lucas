---
title: ADR-0010
status: proposed
date: 2026-12-03
owners: [João]
tags: [orders, drafts, managers, idempotency, authorization]
supersedes: null
superseded_by: null
---

# 0010: Separate draft authorship from seller assignment

## Context

ADR-0009 uses the creation attempt UUID as the order ID. When only sellers
could create drafts, the assigned seller also identified the author for replay.
Managers can now create drafts for any active customer, including customers
without a seller. They can also continue a draft already started by a seller.
The assignment field needs to represent the commercial responsibility for the
order, and replay still needs to distinguish individual creators.

## Decision

- Store seller assignment in nullable `Order.sellerId` and the creator in
  nullable `Order.createdById`. New orders record the authenticated creator.
  A new manager draft is assigned to the customer's current portfolio seller,
  and starts unassigned only when the customer has no portfolio seller. A
  seller draft starts with the seller as its assignee. Editing preserves the
  assignment.
- Match creation replay by the order ID, customer ID and original creator,
  after checking current customer access. Earlier drafts without a recorded
  creator use their assigned seller for replay. A different creator receives
  a generic conflict for the same order ID.
- Managers can list, read and edit drafts for any customer. A seller can
  list, read and edit every draft of the customers in their current portfolio,
  whatever seller is recorded on the draft. A portfolio move therefore hands
  existing drafts to the new seller and removes them from the previous one.
  The recorded seller is not reassigned when the portfolio changes. The order
  row lock and `DRAFT` requirement continue to govern item replacement.
- Return an empty assignment as `sellerId: null` in draft detail and item
  saves. Keep the recorded creator internal to the server. The web scopes
  draft data and queued saves to the authenticated user and role.

## Consequences

### Positive

- A manager's order reaches the seller who owns the customer, and a manager
  can still save an order for a customer without a seller.
- Concurrent retries still identify one order and retain the original
  creator even when a different user edits the draft.
- Existing seller assignments, portfolio rules and item-save locking are
  preserved.

### Negative

- Consumers of draft detail and item saves must accept a null seller ID.
  S2-06 must define what an unassigned order needs before ERP submission.
- The recorded seller can differ from the customer's current portfolio
  seller after a move. S2-06 must use the current portfolio seller, or
  reassign the order, before submission.
- Deploy the migration before starting the updated API and use a web build
  that accepts null before exposing manager access in the editor. Keep a
  nullable-compatible API and schema while unassigned rows exist.
- The creator foreign key restricts deletion of referenced users to preserve
  the identity used for replay.

## Alternatives considered

### Use the manager as the assigned seller

This would preserve a non-null seller ID while treating managers as commercial
assignees and hiding whether the order has an actual seller.

### Leave every manager draft unassigned

This was the first approved workflow. The requirement owner then decided
that a manager's order belongs to the customer's portfolio seller, so the
seller who owns the customer can continue it.

### Reassign the recorded seller during portfolio reconciliation

This would keep `Order.sellerId` aligned with the portfolio at all times, but
it couples order storage to the ERP synchronization and rewrites every open
draft on a move. Access already follows the current portfolio, so the
alignment is left to submission.

### Store creation attempts in a dedicated table

That would preserve authorship for retries at the cost of extra storage and
another consistency boundary. The order already contains the attempt ID and
the customer, so a creator reference on the same row preserves the invariant.

## References

- [ADR-0009 — Draft order identity and edit-to-send boundary](0009-draft-order-identity-and-edit-to-send-boundary.md)
- [Manager drafts change summary](../changes/allow-manager-order-drafts.md)
- [Portfolio seller assignment change summary](../changes/assign-manager-drafts-to-portfolio-seller.md)
- [Manager drafts design](../../openspec/changes/archive/2026-12-03-allow-manager-order-drafts/design.md)
- [Order authorization and replay specification](../../openspec/specs/orders/spec.md)
