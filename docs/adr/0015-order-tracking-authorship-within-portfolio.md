---
title: ADR-0015
status: proposed
date: 2026-12-06
owners: [Benjamim Bahia]
tags: [authorization, orders, sellers, rn-08]
supersedes: null
superseded_by: null
---

# 0015: Order tracking follows authorship within the current portfolio

## Context

Orders already have one access rule (RN-08). ADR-0008 links a customer to its
portfolio seller, and ADR-0010 lets a seller list, read and edit every draft of
the customers in their current portfolio, whoever created it. A manager reaches
every customer.

"Meus pedidos" (S2-09) lists the orders a user created, so it needs authorship,
not the portfolio alone. Authorship alone would let a seller keep seeing, after
a portfolio move, the orders of a customer that now belongs to another seller,
which RN-08 forbids. The reviewer decided on 2026-12-06 that, after a move, only
the portfolio owner sees that customer.

## Decision

- An order belongs to user `U` in order tracking when `created_by_id = U`, or,
  for an order saved before the creator was recorded, when
  `created_by_id IS NULL AND seller_id = U`.
- For a `SELLER`, the order's customer must also be in the seller's current
  portfolio (`customers.seller_id = U`). After a move, the former seller no
  longer sees the order, and the new portfolio seller does not see it in order
  tracking because they did not create it.
- A `MANAGER` is not limited by the portfolio.
- An order outside the scope answers the same `404` as a missing one. The scope
  comes from the session only.
- The draft and submission routes keep the portfolio rule of ADR-0010.

## Consequences

### Positive

- No screen shows a seller a customer outside their current portfolio.
- An order a seller sees in order tracking can also be read through the draft
  routes, so the web can always offer its link.

### Negative

- Two rules decide access to the same orders: a manager draft assigned to a
  seller is in the seller's drafts screen but not in the seller's order tracking.
- After a move, an order the former seller created appears in no seller's order
  tracking; the new seller reaches it only through the customer's drafts.

## Alternatives considered

### Authorship alone

The first version of S2-09. Rejected in review because the former seller kept
seeing a customer that moved away.

### Portfolio alone

Lists orders other users created, which is not "the orders I created".

### Creator or assigned seller

`created_by_id = U OR seller_id = U` puts manager drafts in a seller's list and
no longer means "the orders I created".

## References

- ADR-0008, ADR-0009, ADR-0010
- OpenSpec change `openspec/changes/s2-09-my-orders/` (design D3 and D9, decision Q1)
- Backend pull request #30
