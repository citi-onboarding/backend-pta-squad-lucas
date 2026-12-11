## Why

An order above the available credit is blocked at submission (S2-04 and S2-06), and the seller has no way forward. The PRD (F08, RN-03 and RN-12) lets the seller forward it to finance with a justification, and finance decides whether it ships. The client was already told that such an order "is held for review", and the web menu already shows an empty finance queue. This change closes that path.

## What Changes

- The seller or manager who owns a draft blocked for insufficient credit can forward it to finance with a mandatory justification. The order moves to `AWAITING_FINANCE`.
- Finance reads a queue of the orders awaiting a decision: customer, seller, total, available credit and excess at the time of the block, justification, and who forwarded it and when.
- Finance approves an order (`APPROVED`), and the approval submits it to the ERP through the S2-06 flow, with the same single-dispatch guarantee and error handling. The credit limit no longer blocks that order, but an inactive customer still does (RN-02).
- Finance rejects an order with a mandatory reason (`REJECTED`). The order stays closed.
- Only `FINANCE` approves or rejects; the API refuses everyone else.
- Every transition is recorded in the order status history with date, time, and user.
- The tracked order detail (My orders) adds the justification and the rejection reason.

Non-goals:

- No new database migration: the statuses and fields already exist.
- A block for an inactive customer cannot be forwarded.
- No notification (e-mail or push) of the decision.
- No edit of the order while it waits for finance, and no reopening of a rejected order.
- The queue shows the credit snapshot taken at the block; it does not re-read the ERP.

## Capabilities

### New Capabilities

- `finance-approval`: forwarding a credit-blocked order to finance, the finance queue, approval with submission, rejection with a reason, and the decision shown to the seller.

### Modified Capabilities

None. The S2-06 submission rules stay as they are for every order that finance has not approved.

## Impact

- **API:** new routes `POST /api/v1/orders/{id}/forward` (seller or manager), `GET /api/v1/orders/finance-queue`, `POST /api/v1/orders/{id}/approve` and `POST /api/v1/orders/{id}/reject` (finance only). `GET /api/v1/orders/mine/{id}` adds two nullable fields. `openapi.json` is regenerated.
- **Database:** no migration. Uses `Order.justification`, `Order.rejectionReason`, the `AWAITING_FINANCE`, `APPROVED` and `REJECTED` statuses, and `OrderStatusHistory`.
- **Security:** route guard and service rule both restrict approval and rejection to `FINANCE`. Justification and reason are never logged.
- **Observability:** no new logs; the history is the audit trail.
- **Business:** RN-03, RN-07, RN-12 and RN-02 as described above.
- **Documentation:** `docs/changes/s3-07-finance-approval.md` at closing; ADR evaluated then.
