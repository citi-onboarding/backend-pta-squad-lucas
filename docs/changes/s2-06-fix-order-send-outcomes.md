---
change_id: s2-06-fix-order-send-outcomes
date: 2026-12-04
status: in-progress
owners: [João]
tags: [orders, erp]
related_adrs: [ADR-0013]
openspec_change: openspec/changes/archive/2026-12-04-s2-06-fix-order-send-outcomes/
---

# Require HTTP 201 to confirm an ERP order submission

## Objective

Keep the order recoverable when the ERP sends an undocumented success status.

## Change made

The ERP adapter checks for HTTP 201 before parsing an acceptance response.
The order service continues to check that the accepted order matches the
submission before recording it as sent.

## Resulting behavior

- A valid HTTP 201 for the submitted order can confirm the send.
- An HTTP 202 with a matching order body produces `order-send-uncertain`.
  The dispatch marker remains stored and the next action is `reconcile`.

## Impact

The portal API continues to return the existing uncertain response. There are
no changes to the release sequence, schema, environment, dependency or retry
policy.

## Validations executed

- `pnpm format:check`: `All matched files use Prettier code style!`.
- `pnpm verify`: typecheck and lint exited 0. Vitest reported 675 unit tests
  and 3 architecture tests passed. Strict OpenSpec reported 25 passed,
  0 failed. The OpenAPI and skills checks exited 0.
- `pnpm build`: typecheck and TypeScript build exited 0.
- `pnpm test:coverage`: 675 tests passed. Statements 97.79%, branches 95.45%,
  functions 98.43%, lines 97.71%.
- `pnpm test:integration --shard=1/3`: 104 passed in 10 files.
- `pnpm test:integration --shard=2/3`: 158 passed in 10 files.
- `pnpm test:integration --shard=3/3`: 223 passed in 10 files.
- `pnpm test:container`: `All migrations have been successfully applied.`
  and `Production container smoke test passed.`.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-04-s2-06-fix-order-send-outcomes/proposal.md)
- [Orders delta](../../openspec/changes/archive/2026-12-04-s2-06-fix-order-send-outcomes/specs/orders/spec.md)
- [Design](../../openspec/changes/archive/2026-12-04-s2-06-fix-order-send-outcomes/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-04-s2-06-fix-order-send-outcomes/tasks.md)
- [ADR-0013](../adr/0013-reconcile-uncertain-erp-order-submissions.md)

## Usage

After an uncertain send, use the existing recovery action to consult the ERP.

## Implementation notes

New ADR: Not applicable. The adapter now enforces the acceptance rule already
recorded in ADR-0013. The change introduces no new system boundary,
compatibility or privacy guarantee, dependency or infrastructure decision.
