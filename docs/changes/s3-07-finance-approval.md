---
change_id: s3-07-finance-approval
date: 2026-12-09
status: in-progress
owners: []
tags: [orders, finance, credit]
related_adrs: [ADR-0022]
openspec_change: openspec/changes/s3-07-finance-approval/
---

# Finance approval of orders above the credit limit

## Objective

Give the seller a way forward when an order exceeds the available credit: forward it to finance with a justification, and let finance approve it for the ERP or reject it with a reason (F08, RN-03, RN-12).

## Change made

- New `src/modules/orders/order-finance.{schemas,service,repository,openapi}.ts`. `OrderFinanceService` forwards, lists the queue, approves and rejects under the same row lock as a submission.
- `OrderSendService` gains `sendApproved` and `isFinanceApproved`. The approval reuses the claim, lease, dispatch marker and outcome handling of S2-06; the excess is allowed only for an approved order, and `FINANCE` reaches only an approved order. `conflict` and `transition` are now exported for the finance service.
- `orders.router.ts` registers `GET /finance-queue`, `POST /:id/approve` and `POST /:id/reject` before the seller and manager guard, each behind `requireRole("FINANCE")`; `POST /:id/forward` stays behind the seller and manager guard. `create-app.ts` shares one send service between both.
- The tracked order detail (`GET /orders/mine/:id`) adds `justification` and `rejectionReason`.
- `openapi.json` regenerated; `orders.openapi.ts` now imports `order-finance.openapi.ts`, so the four finance routes are in the contract.
- PR review fixes (correcao-pr, 11/12, design D10 to D12): the forward runs the item checks of a send and requires the pending price confirmation (`priceConfirmationId`, optional in the body), which it records; a stored outcome replaced by a concurrent submission refuses the forward under the row lock.

- Only finance resends an approved order (Lucas, 11/12, design D13 to D15): `POST /:id/approve` resumes an approved order in `APPROVED`, `SENDING` or `SEND_ERROR` through `sendApproved` without a new approval entry; the seller send claim refuses a `SELLER` or `MANAGER` on an approved order outside `DRAFT` with `409 order-finance-resend` before any ERP request; every send result gains `financeApproved`; the finance queue lists approved orders not yet in the ERP, with `status` and `nextAction`. `nextActionOf` is exported from the send service for the queue. The queue repository method is `listQueue`, and its rows carry the latest `APPROVED` or `DRAFT` decision so the queue applies the same approval rule as `isFinanceApproved`.

## Resulting behavior

- A draft above the available credit can be forwarded by its seller or a manager with the current revision and a justification of 1 to 500 characters; it becomes `AWAITING_FINANCE`. A stored refusal of that revision for insufficient credit decides; otherwise the forward checks the current ERP credit and stores its `insufficient-credit` decision, so a draft blocked only by the synchronized credit (whose send the web disables) can be forwarded too. Within the limit, an inactive customer, or another status answer `409 order-not-forwardable`; a stale revision answers `409 order-draft-changed`; an ERP check that cannot complete answers `503 order-credit-unavailable`. A draft that fails the item checks of a send answers `409 order-not-forwardable`; new ERP prices waiting for confirmation require the matching `priceConfirmationId` (else `409 order-price-changed`), and the forward then counts as the seller's confirmation, so the approved order reaches the ERP only with confirmed prices.
- `FINANCE` lists the waiting orders and the approved orders not yet in the ERP (`APPROVED`, `SENDING`, `SEND_ERROR`), first forwarded first, each with `status`, `nextAction` (`none`, `wait`, `retry-send`, `reconcile`), customer, seller, total, available credit and excess recorded at the block (null once a send outcome replaced it), justification, and who forwarded and when. Sent orders and send errors that a seller sent without approval do not appear.
- `FINANCE` approves: `AWAITING_FINANCE → APPROVED → SENDING → SENT_TO_ERP`, one ERP order. When the send does not reach the ERP the answer is still `200` with the send status; only finance retries it, by approving again, without a new approval entry; the seller's send answers `409 order-finance-resend` and the seller's status read answers `200` with `financeApproved`. An inactive customer still refuses (back to `DRAFT`).
- `FINANCE` rejects with a reason of 1 to 500 characters: `REJECTED`, closed for good.
- `SELLER`, `MANAGER` and `ADMIN` get `403` on the queue, approval and rejection.
- Every transition is in `order_status_history` with the user and the time.

## Impact

- API additions only; the tracked detail gains two nullable fields. No migration.
- The web change `s3-07-web-finance-queue` consumes these routes.
- `CREDIT_BLOCKED` remains unused (ADR-0022).

## Validations executed

- Red: `pnpm exec vitest run src/modules/orders/order-finance.service.test.ts` failed (module missing); `pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-finance-approval.integration.test.ts` 32 failed and 4 passed (existing guards).
- Green: unit 37 passed; integration 37 passed.
- Forward without a stored refusal (design D1b, found while preparing the demonstration): Red with 2 unit and 2 integration failures, Green with unit 41 and integration 39 passed.
- `pnpm format:check`: passed.
- `pnpm verify` (typecheck, lint, 1206 unit tests, architecture, `openspec validate --all --strict`, `openapi:check`, `skills:check`): passed.
- `pnpm test:integration`: 682 passed after updating the exact detail assertion of `create-app-order-tracking.integration.test.ts` with the two new fields.
- `pnpm test:coverage`: 1206 passed, statements 97.9 %, branches 95.5 %.
- `pnpm build`: passed.
- PR review fixes (11/12), after merging `develop` (ADR renumbered to 0022): Red with 11 unit and OpenAPI failures and 5 integration failures (`pnpm exec vitest run src/modules/orders/order-finance.service.test.ts src/modules/orders/order-finance.openapi.test.ts`; `pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-finance-approval.integration.test.ts`), plus 2 unit failures for a block replaced under the lock; the approval voided by a return to `DRAFT`, the approval rule and `FINANCE` on the seller send route already passed and now guard against regressions. Green: unit and OpenAPI 58 passed, finance integration 47 passed. Refactor: the outcome comparison uses `isDeepStrictEqual`. Gates: `pnpm format:check` passed; `pnpm verify` 1475 passed; `pnpm test:integration` 869 passed; `pnpm test:coverage` 1475 passed; `pnpm build` passed.
- Only finance resends (11/12, tasks 8.2 to 8.6): Red with 25 unit failures (`order-finance.service.test.ts`, new `order-send.service.test.ts`) and 7 integration failures; Green with the unit, OpenAPI and finance integration files passing (finance integration 53 passed). Refactor: the queue row carries `latestDecision` instead of two timestamps, `listAwaiting` renamed `listQueue`. Gates: `pnpm format:check` passed; `pnpm verify` 1503 passed; `pnpm test:coverage` 1503 passed, statements 98.76 %, branches 94.11 %; `pnpm build` passed; `pnpm test:integration` 875 passed.
- `pnpm test:container`: Not applicable; no runtime delivery, migration or Docker change.

## Related artifacts

- Proposal: `openspec/changes/s3-07-finance-approval/proposal.md`
- Specification: `openspec/changes/s3-07-finance-approval/specs/finance-approval/spec.md`
- Design: `openspec/changes/s3-07-finance-approval/design.md`
- Tasks: `openspec/changes/s3-07-finance-approval/tasks.md`
- ADR: `docs/adr/0022-finance-approval-state-model.md`

## Usage

- Seller: `POST /api/v1/orders/{id}/forward` with `{ "draftRevision", "justification", "priceConfirmationId"? }` after a `409 order-credit-blocked` with `insufficient-credit`.
- Finance: `GET /api/v1/orders/finance-queue`, `POST /api/v1/orders/{id}/approve` (empty body), `POST /api/v1/orders/{id}/reject` with `{ "reason" }`.

## Implementation notes

- Queue amounts come from the stored credit decision of the block; the queue never calls the ERP.
- An approval interrupted before the claim leaves `APPROVED`; approving again resumes it (a seller's send is refused with `order-finance-resend`).
