---
title: ADR-0020
status: proposed
date: 2026-12-09
owners: []
tags: [orders, finance, credit]
supersedes: null
superseded_by: null
---

# 0020: A credit-blocked order stays a draft until forwarded, and the approval is read from the status history

## Context

The PRD state machine (RN-12) names `CREDIT_BLOCKED → AWAITING_FINANCE → APPROVED | REJECTED`. The S2-06 submission returns a credit refusal to `DRAFT` with the stored outcome `order-credit-blocked`, and its change document deferred the credit transitions to the finance approval card (S3-07). Every draft operation (read, list, item save, credit check) and the S2-04 web editor accept only `DRAFT`. An approved order must reuse the single-dispatch submission flow (ADR-0013) and keep its approval across retries after `SEND_ERROR`, while an inactive customer must still refuse it (RN-02).

## Decision

- A submission refused for insufficient credit keeps returning the order to `DRAFT` with the stored credit decision. The seller or a manager forwards that draft, with an unchanged draft revision and a justification, and the history records `DRAFT → AWAITING_FINANCE`. Without a stored refusal of that revision, the forward checks the current ERP credit and stores its `insufficient-credit` decision first, so a draft blocked by the synchronized credit is forwardable too. `CREDIT_BLOCKED` is not written.
- Only `FINANCE` moves `AWAITING_FINANCE` to `APPROVED` or `REJECTED`. The approval then submits through the same send service: `APPROVED → SENDING → …`.
- An order counts as approved while its latest `APPROVED` history entry is newer than its latest `DRAFT` entry. While approved, the excess does not refuse the submission and `FINANCE` may act on it; any return to `DRAFT` voids the approval. No column stores the approval.

Future changes must preserve: no order above the limit reaches the ERP without a `FINANCE` approval entry after its last return to `DRAFT`.

## Consequences

### Positive

- No migration and no change to the S2-04 editor or the S2-06 draft operations; the seller can still reduce a blocked order to fit the limit.
- The history alone proves who approved what and when (RN-12 audit).
- Retries after `SEND_ERROR` keep the approval without new state.

### Negative

- `CREDIT_BLOCKED` stays in the enum but unused; status filters never return it.
- The approval rule depends on history order, so history entries must keep being written for every status change.

## Alternatives considered

### Move the refused order to `CREDIT_BLOCKED`

Follows the RN-12 names literally, but every draft operation, its tests and the S2-04 editor would need to accept the new status, plus a reopen transition back to `DRAFT`. Rejected for the risk and size on an optional card.

### Store the approval in a column

Clear to query, but needs a migration and must be cleared on every return to `DRAFT`, duplicating what the history already records.

## References

- `openspec/changes/s3-07-finance-approval/` (design D1 to D4)
- `docs/changes/s3-07-finance-approval.md`
- `docs/changes/s2-06-fix-review-findings.md` (deferred credit block transition)
- ADR-0011, ADR-0013
