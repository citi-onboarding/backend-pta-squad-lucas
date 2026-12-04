## Context

See proposal.md - Why. Orders store the assigned seller (`seller_id`, nullable) and the creator (`created_by_id`) separately. Seller access today requires both the order's seller and the customer's current portfolio seller to be the requester. Managers bypass both checks.

## Goals / Non-Goals

**Goals:** Assign manager drafts from the portfolio at creation and decide seller access from the customer's current portfolio alone.

**Non-Goals:** Reassigning stored orders when portfolios change, and any change to replay identity.

## Decisions

1. **Assignment at creation.** A manager draft takes the customer's `sellerId` read during the access check of the same request. A customer without a portfolio seller produces an unassigned draft. Alternative rejected: refusing creation without a seller, because the owner allows it.
2. **Seller access by current portfolio.** Reading, editing and listing drafts require only that the customer's current portfolio seller is the requester. The order's recorded seller no longer restricts access. This lets a seller who receives a customer continue its drafts and removes access from the previous seller. Alternative rejected: reassigning `orders.seller_id` during portfolio reconciliation, which couples the orders and ERP sync modules and rewrites every open draft; the owner chose to leave it to S2-06.
3. **Replay unchanged.** Replay still matches the effective creator, so a seller cannot replay a manager's creation attempt and vice versa.

## Risks / Trade-offs

- [The recorded seller of a draft can differ from the current portfolio seller after a move] → Access does not depend on it; S2-06 must use the customer's current seller, or reassign the order, before sending it to the ERP.
- [A draft without a seller stays unassigned after the customer later gets a seller] → The new portfolio seller still accesses it through the customer; assignment is settled at submission by S2-06.

## Migration Plan

No migration. Deploy with the web builder; rollback restores the previous access rule without data changes.
