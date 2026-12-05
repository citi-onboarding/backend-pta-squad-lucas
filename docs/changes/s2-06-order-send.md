---
change_id: s2-06-order-send
date: 2026-12-04
status: in-progress
owners: [João]
tags: [orders, erp, submission]
related_adrs: [ADR-0013]
openspec_change: openspec/changes/archive/2026-12-04-s2-06-order-send/
---

# Send order drafts to the ERP

## Objective

Submit a reviewed draft to the ERP once, report the accepted result and recover
safely when the response is lost.

## Change made

The send service uses the same row lock as item replacement. A persisted
attempt number and dispatch marker coordinate competing requests and recovery.
The status history is written in the same transaction as each change. ERP data
and serialized responses are validated at their API boundaries.

## Resulting behavior

- The backend checks current products, prices and credit before dispatch. A
  price change produces a confirmation for the current draft revision.
- The immutable order ID is the ERP key and reference. Verified acceptance
  stores the ERP number and total. History captures discrepancies, including
  offsetting unit-price differences.
- After possible dispatch, a recoverable request consults the paginated ERP
  list and accepts a verified order independently of its position.
- Access follows the current portfolio and the order builder's seller and
  manager rules. A credit block or price change returns the order to draft.

## Impact

- `GET` and `POST /api/v1/orders/{id}/send` expose submission and history. The
  draft API returns the revision required by the submit request.
- The migrations add submission state, `order_status_history` and nullable
  acceptance totals. Existing rows can have empty history, and older history
  entries return a null discrepancy. Apply migrations before the new backend
  and deploy the backend before the new web build.
- Rollback restores the prior web and API binaries while retaining the additive
  database schema and event history.
- [ADR-0013](../adr/0013-reconcile-uncertain-erp-order-submissions.md) records
  the durable ERP identity, recovery and amount decisions.

## Validations executed

Run from the worktree based on `origin/develop` at `4b6b7ae`.

- `pnpm format:check` → `All matched files use Prettier code style!`.
- `pnpm verify` → `Tests 638 passed (638)`, `Tests 3 passed (3)` for the
  architecture gate, and `Totals: 24 passed, 0 failed (24 items)`. Typecheck,
  lint, OpenAPI consistency and the skills check exited 0.
- `pnpm build` → typecheck and TypeScript build exited 0.
- `pnpm test:coverage` → 638 tests passed. The configured scope reported
  97.82% statements, 95.13% branches, 98.27% functions and 97.76% lines.
- The first `pnpm test:integration` run received `SIGTERM` before summarizing.
  The complete rerun covered 29 files and 450 passing tests.
  - `pnpm test:integration --shard=1/3 --reporter=verbose` → 104 passed in 10 files.
  - `pnpm test:integration --shard=2/3 --reporter=verbose` → 158 passed in 10 files.
  - `pnpm test:integration --shard=3/3 --reporter=verbose` → 188 passed in 9 files.
- `pnpm test:container` → `All migrations have been successfully applied.`
  and `Production container smoke test passed.`
- The send integrations assert one POST across concurrent sends and a repeated
  request after acceptance. The integrated demonstration with the web and a
  simulated ERP verified one POST for the order with a lost response and one
  listing GET during recovery.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-04-s2-06-order-send/proposal.md)
- [Orders specification delta](../../openspec/changes/archive/2026-12-04-s2-06-order-send/specs/orders/spec.md)
- [Order state storage specification delta](../../openspec/changes/archive/2026-12-04-s2-06-order-send/specs/order-state-storage/spec.md)
- [Design](../../openspec/changes/archive/2026-12-04-s2-06-order-send/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-04-s2-06-order-send/tasks.md)
- [OpenAPI](../../openapi.json)
- [ADR-0013](../adr/0013-reconcile-uncertain-erp-order-submissions.md)
- [Controlled ERP probe](evidence/s2-06-order-send/erp-probe.mjs)

## Usage

Submit a draft with `POST /api/v1/orders/{id}/send` and its `draftRevision`.
Include `priceConfirmationId` after reviewing a price change. Use
`GET /api/v1/orders/{id}/send` for status and an empty POST body when the
result exposes a recovery action.

## Implementation notes

The server gives a send request 20 seconds. A claim becomes recoverable after
60 seconds. Recovering after possible dispatch relies on a complete, validated
ERP listing. The real ERP probe awaits approved test inputs.
