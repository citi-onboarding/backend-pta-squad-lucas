---
change_id: s2-06-fix-review-findings
date: 2026-12-05
status: in-progress
owners: [Lucas]
tags: [orders, erp, security]
related_adrs: [ADR-0013]
openspec_change: openspec/changes/archive/2026-12-05-s2-06-fix-review-findings/
---

# Keep ambiguous dispatches uncertain and limit sends per user

## Objective

Close two gaps found in the S2-06 review. An earlier attempt that may have reached the ERP must keep the order uncertain (RN-07), and one user must not spend the shared ERP key quota (RN-15).

## Change made

- The ERP adapter returns `uncertain` for a `400` or `401` when an earlier attempt of the same dispatch failed with a network error or timeout. Without an earlier ambiguous attempt it still returns `not-created`.
- Application composition builds a per-user limiter for `POST /api/v1/orders/{id}/send`: 10 requests per minute, keyed by the authenticated user ID. The orders router runs it after the role guard. Over the limit, the route returns the `order-send-rate-limited` problem with `429` and `Retry-After`. The limiter is on by default outside the `test` environment, and `createApp({ limitOrderSends })` overrides it.
- `openapi.json` documents the `429` response.

## Resulting behavior

- A timeout followed by a `400` or `401` leaves the order in `SEND_ERROR` with `order-send-uncertain` and `reconcile`. The next send consults the ERP listing before any POST, and finds the order if the first attempt created it.
- A `400` or `401` without an earlier ambiguous attempt still leaves `order-send-unavailable` and `retry-send`.
- A user's eleventh send request within a minute returns `429`, contacts no ERP endpoint and leaves the order and its history unchanged. Status reads and other users are not affected.
- A credit block during submission still returns the order to `DRAFT` with the `order-credit-blocked` outcome. See the implementation notes.

## Impact

- API: adds a documented `429` response to the send operation. Existing response shapes are unchanged. The web PR of S2-06 should show the wait when it receives `order-send-rate-limited`.
- Database: no migration.
- Security: protects the shared ERP key quota. No new log or stored data.
- Risk: the limiter keeps its counters in process memory, so each API instance counts separately.

## Validations executed

- `vitest run src/shared/erp/erp-orders.test.ts`: Red with 2 failures (`not-created` instead of `uncertain`), Green with 38 passed.
- `vitest run --config vitest.integration.config.ts src/app/create-app-order-send.integration.test.ts`: Red with 4 failures in the new and updated scenarios, Green and Refactor with 107 passed. With `create-app-orders.integration.test.ts`: 207 passed.
- `pnpm typecheck` and `pnpm lint`: passed.
- `openspec validate s2-06-fix-review-findings --strict`: valid.
- `pnpm format:check` (with `--end-of-line auto` on Windows): passed.
- `pnpm verify`: typecheck, lint, 677 unit tests, 3 architecture tests, strict OpenSpec validation of 25 items, `openapi:check` and `skills:check` passed.
- `pnpm test:coverage`: 677 passed, 97.79% statements and 95.5% branches, thresholds met.
- `pnpm build`: passed.

## Related artifacts

- Proposal: `openspec/changes/archive/2026-12-05-s2-06-fix-review-findings/proposal.md`
- Specification delta: `openspec/changes/archive/2026-12-05-s2-06-fix-review-findings/specs/orders/spec.md`
- Design: `openspec/changes/archive/2026-12-05-s2-06-fix-review-findings/design.md`
- Tasks: `openspec/changes/archive/2026-12-05-s2-06-fix-review-findings/tasks.md`
- ADR: [ADR-0013](../adr/0013-reconcile-uncertain-erp-order-submissions.md)

## Usage

Not applicable. The send route applies the limit by itself. Tests that exercise it pass `limitOrderSends: true` to `createApp`.

## Implementation notes

- **Deferred credit block transition.** The PRD state machine (RN-12) moves a credit-blocked order to `CREDIT_BLOCKED`, then `AWAITING_FINANCE`, then `APPROVED` or refused. This change keeps returning the order to `DRAFT`. Moving it to `CREDIT_BLOCKED` would require the draft read, list and item save to accept that status. It would also change the S2-04 rule that a credit check leaves the order in `DRAFT`, and break the web editor that shows the block on the draft. The finance approval card owns these transitions and the web work. RN-03 holds in the meantime: an order above the limit is never sent to the ERP.
- A `422` after an ambiguous attempt stays a refusal, as the existing specification defines.
