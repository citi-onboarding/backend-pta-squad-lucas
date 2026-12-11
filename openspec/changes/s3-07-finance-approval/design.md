## Context

See proposal.md for the motivation. Today a credit refusal during submission (S2-06) returns the order to `DRAFT` and stores the outcome `order-credit-blocked` with the credit decision (`totalCents`, `availableCreditCents`, `excessCents`). Saving items clears that outcome. The S2-06 change document deferred the RN-12 credit transitions to this card. The send flow already guarantees a single ERP dispatch through a row lock, a lease, an attempt fence and a dispatch marker.

## Goals / Non-Goals

**Goals:** reuse the S2-06 submission flow for the approved order without a second dispatch path; keep the S2-04 draft editor unchanged; enforce the finance role in the route and in the service.

**Non-Goals:** no migration, no notification, no re-read of the ERP credit for the queue.

## Decisions

- **D1 · The blocked order stays a draft until it is forwarded.** Forwarding starts from `DRAFT` with a stored `order-credit-blocked` outcome of kind `insufficient-credit`, and the history records `DRAFT → AWAITING_FINANCE`. Rejected alternative: move the order to `CREDIT_BLOCKED` at the refusal. It would follow the RN-12 names literally, but the draft read, the draft list, the item save, the credit check and the S2-04 web editor all accept only `DRAFT`, so the seller could no longer reduce the order to fit the limit without a new reopen transition and changes to S2-04 and S2-06 tests. The refusal itself is already in the history (`SENDING → DRAFT`, reason `order-credit-blocked`). The `CREDIT_BLOCKED` status remains unused.
- **D1b · A draft blocked by the synchronized credit can be forwarded too.** The web disables the send while the synchronized credit is insufficient, so such a draft never gets an ERP refusal. Without a stored refusal for the unchanged revision, the forward checks the current ERP credit (outside the row lock, like a send) and stores the `insufficient-credit` decision as the order's credit outcome before moving it, under the lock and only if the revision is unchanged. An allowed credit or an inactive customer refuses the forward; an unavailable check answers `503 order-credit-unavailable`. Found while preparing the demonstration (09/12).
- **D2 · The forward requires the draft revision.** The stored outcome is cleared when items are saved, and the revision proves the seller forwards exactly the order that was refused.
- **D3 · The approval reuses the send service.** `OrderSendService` gains `sendApproved(actor, orderId)`. It claims an `APPROVED` order (`APPROVED → SENDING`) and runs the same verification, marker, POST and outcome handling. The finance service records `AWAITING_FINANCE → APPROVED` under the row lock and then calls it. An approval interrupted between both steps leaves the order in `APPROVED`; a new approval of an `APPROVED` order resumes the submission, and so does a seller's send.
- **D4 · The approval is read from the history.** An order is approved while its last `APPROVED` entry is newer than its last `DRAFT` entry. Then the excess does not refuse the submission, retries after `SEND_ERROR` keep the approval, and any refusal that returns the order to `DRAFT` voids it. No new column is needed. The credit check still runs, so an inactive customer refuses (RN-02).
- **D5 · Finance reaches the order only through the approval.** The send access rule adds `FINANCE` only for an approved order, so `FINANCE` still cannot use the seller send route (its route guard refuses `FINANCE`), and the dispatch marker re-check keeps working with the finance actor.
- **D6 · The approval answers the submission result.** The decision is recorded even when the ERP is unavailable or a product changed, so `POST /approve` answers `200` with the send result instead of the send problem. The seller follows up as with any send.
- **D7 · Routes.** The finance routes are registered in the orders router before the seller and manager guard, each with its own `FINANCE` guard; the service checks the role again. `POST /:id/forward` stays behind the seller and manager guard.
- **D8 · Queue values.** Total, available credit and excess come from the stored credit decision, which is the amount the seller saw at the block. The total equals the current order total because the revision is unchanged since the block. The queue has no pagination: the challenge has few testers.
- **D9 · Text rules.** Justification and rejection reason are trimmed, 1 to 500 characters. History reasons stay codes (`finance-forwarded`, `finance-approved`, `finance-rejected`); the free text lives in the order fields.

- **D10 · The forward applies the submission checks (PR review, 11/12).** An approved order skips the `DRAFT`-only checks of the claim, so they run at the forward instead: the item checks, and the price confirmation when the draft waits for one. The forward body gains an optional `priceConfirmationId`; a matching one clears the pending price review under the lock, a missing or different one answers `409 order-price-changed`. Refusing without accepting the confirmation was rejected: the builder hides the price review while the synchronized credit is insufficient, so the seller could neither confirm nor forward.
- **D11 · The stored block is decided under the lock.** The stored refusal is read again under the row lock; if a concurrent submission replaced it, the forward answers `409 order-not-forwardable`.
- **D12 · The contract imports the finance OpenAPI module** with the send and tracking ones, so the generated `openapi.json` lists the four routes.

## Risks / Trade-offs

- [The `CREDIT_BLOCKED` status is never written] → documented here and in the change document; the history still shows the refusal and the forward.
- [Queue values are a snapshot] → the approval re-runs the credit check, so only the inactive-customer rule can change the outcome; the queue labels the values as recorded at the block.
- [An approved order that returns to `DRAFT` needs a new forward] → intended: the seller must review the new prices or items, and finance decides again.

## Migration Plan

No migration. The routes are additive; the tracked order detail adds two nullable fields. Rollback is a revert of the code.
