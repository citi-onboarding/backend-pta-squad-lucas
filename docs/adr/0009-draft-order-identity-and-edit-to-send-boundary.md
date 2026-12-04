---
title: ADR-0009
status: proposed
date: 2026-12-03
owners: [João]
tags: [orders, idempotency, portfolio, credit, erp, transactions]
supersedes: null
superseded_by: null
---

# 0009: Draft order identity and edit-to-send boundary

## Context

Sellers can deliberately create multiple drafts for one customer. Losing the
creation response must leave the seller able to reopen the same order. The
credit check and ERP submission need the saved items, total and price snapshots.
An edit and a submission can overlap on the same order.

## Decision

- The client generates one UUID for each explicit creation and reuses it for
  retries of that attempt. That UUID becomes `Order.id`. PostgreSQL enforces
  uniqueness through the primary key, including concurrent requests.
- Creation and replay check current customer portfolio access first. A new
  draft requires an active customer. Replay returns the original ID when the
  seller, customer and draft ID match, even if the customer became inactive or
  the order left `DRAFT`. An unrelated collision returns a generic conflict.
  The separate, server-generated `sendKey` is reserved for submission and
  stays out of the draft API.
- Reading or editing a draft requires original seller ownership and current
  portfolio access. An inaccessible resource returns `404`. An authorized
  order outside `DRAFT` returns `409 order-not-editable`.
- An item save replaces the complete set and stores the item subtotals and
  order total in the same transaction. It locks the order row and checks
  `DRAFT` under that lock. A retained line keeps its saved unit price and
  identity. A new line uses the synchronized list price.
- S2-06 must coordinate its transition to `SENDING` on the same order row
  and use the latest committed items and total. If a save reaches the lock
  after that transition, it observes the new state and returns `409`. S2-04
  consumes the committed draft total for the credit decision. How to handle
  submission retries and ERP responses remains with S2-06.

## Consequences

### Positive

- A repeated creation can recover its original ID without a separate
  idempotency table. An intentional new UUID produces a separate draft.
- Repeating the same complete item replacement preserves quantities and the
  saved unit price.
- Editing and the future submission transition share an explicit consistency
  rule. Credit and submission can use a single committed order snapshot.

### Negative

- A client must keep its attempt UUID while retry is possible. Once a new UUID
  is generated, the API treats it as a new creation.
- Parallel full replacements of the same draft serialize in database order.
  A later replacement can supersede a previous set.
- The S2-06 implementation must test the overlap between its transition and
  a concurrent save. S2-01 tests rejection once the order is already
  `SENDING`.

## Alternatives considered

### One draft per seller and customer

A unique seller–customer key would simplify retries but prevent the seller
from keeping separate orders for the same customer.

### Separate creation idempotency table

A new table would add storage and cleanup for a token whose lifetime and
identity already match the order.

### Send item deltas and read the order before submission

Item deltas would need their own retry identity. A submission read outside
the order's serialization boundary could race with the last saved item set.

## References

- [S2-01 design and HTTP contract](../../openspec/changes/archive/2026-12-03-s2-01-order-builder/design.md)
- [Order draft specification](../../openspec/specs/orders/spec.md)
- [S2-01 change summary](../changes/s2-01-order-builder.md)
- [Customer portfolio reconciliation](https://github.com/citi-onboarding/backend-pta-squad-lucas/pull/18)
