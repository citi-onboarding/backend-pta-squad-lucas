---
title: ADR-0011
status: proposed
date: 2026-12-03
owners: [João]
tags: [orders, credit, erp, submission]
supersedes: null
superseded_by: null
---

# 0011: Authorize submission only on a completed current ERP credit check

## Context

A draft shows a credit decision computed from synchronized data. The customer
status, limit and unpaid receivables can change in the ERP before the order is
submitted. The ERP can also fail or return data that is invalid or incomplete.
S2-06 will submit orders and needs a durable contract for when submission is
allowed.

## Decision

- Submission is decided by the check run at send time: it calls
  `checkCredit(order, "erp")` (`src/modules/orders/credit-check.ts`) with the
  total it will actually submit.
- `GET /api/v1/orders/{id}/credit-check?source=erp` exposes the same check read
  only, so the actor sees the answer before sending exists. An `allowed` answer
  from it authorizes nothing later: S2-06 must check again when it submits.
- `source=cache` decides from synchronized data. It informs the actor and never
  authorizes submission.
- Only `allowed` authorizes submission. `customer-not-active` and
  `insufficient-credit` are business blocks.
- `unavailable` means the check could not complete. It is not a business block
  and never authorizes submission.
- The `erp` check never falls back to synchronized or partial data. A missing or
  mismatched record, a failed or invalid page, a count different from the
  announced total or a repeated title number makes it `unavailable`.
- The same `evaluateCredit` rule decides for synchronized and current data.
- The `erp` check reads no local state and changes none. S2-06 owns the order
  transition and the coordination with concurrent edits (ADR-0009).
- The check does not decide access or seller assignment. Those follow
  ADR-0010: a seller reaches the drafts of their current portfolio, and S2-06
  must use the current portfolio seller, or reassign the order, before
  submission.

## Consequences

### Positive

- An ERP failure cannot authorize an order that has become ineligible.
- Callers can tell a business block from a verification that must be retried.

### Negative

- Submission depends on ERP availability and quota.
- The ERP client retries, so a check can take long inside a request.
- S2-06 must handle `unavailable` and test it.
- The ERP only exposes receivables issued from 2026-10-01 onward, so a
  completed check can still miss older unpaid titles.
- Page reads are not a snapshot. The count and distinct title checks do not
  detect every change made during a read.

## Alternatives considered

### Fall back to the synchronized decision when the ERP fails

Submission would stay available, but stale data could authorize an order for a
customer who is now blocked or out of credit.

### Report an ERP failure as a business block

The caller would need one outcome less, but the user would be told the customer
has no credit when nothing was verified.

## References

- [S2-04 design](../../openspec/changes/archive/2026-12-03-s2-04-order-credit-block/design.md)
- [S2-04 specification delta](../../openspec/changes/archive/2026-12-03-s2-04-order-credit-block/specs/orders/spec.md)
- [S2-04 change summary](../changes/s2-04-order-credit-block.md)
- [Check on send design](../../openspec/changes/archive/2026-12-03-s2-04-credit-check-on-send/design.md)
- [Check on send change summary](../changes/s2-04-credit-check-on-send.md)
- [ADR-0002 — ERP API access](0002-erp-api-access.md)
- [ADR-0010 — Draft authorship and seller assignment](0010-separate-draft-authorship-from-seller-assignment.md)
- [ADR-0009 — Draft order identity and edit-to-send boundary](0009-draft-order-identity-and-edit-to-send-boundary.md)
