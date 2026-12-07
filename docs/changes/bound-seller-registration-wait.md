---
change_id: bound-seller-registration-wait
date: 2026-12-03
status: in-progress
owners: [João]
tags: [customers, portfolio, sellers, erp-sync, user-administration]
related_adrs: [ADR-0008]
openspec_change: openspec/changes/archive/2026-12-03-bound-seller-registration-wait/
---

# Bound the seller registration lock wait

## Objective

Give administrators a retryable response when sustained portfolio contention
prevents seller registration. Preserve the atomic creation of the account and
invitation and the assignment of its customer portfolio.

## Change made

Seller registration applies a two-second PostgreSQL `lock_timeout` while
acquiring the shared transaction-scoped advisory lock. Once acquired, it
restores the transaction's prior lock setting. An acquisition timeout rolls
back the transaction and is reported as HTTP `503` Problem Details.

## Resulting behavior

- If the sync releases the lock within the acquisition budget, registration
  returns `201` with the invitation and links matching customers, including
  customers just imported by the sync.
- If the wait expires, the request returns a retryable `503` and leaves the
  account, invitation, and customer links untouched. A subsequent submission
  can succeed after the lock is released.
- Existing registration conflicts and unexpected database failures retain
  their respective responses.

## Impact

- The generated OpenAPI documents the new `503` on `POST /api/v1/users`.
  Existing successful payloads, uniqueness conflicts, and authentication
  remain compatible. The registration form already displays a retry message
  for server failures and enables resubmission.
- The change uses the existing schema and advisory lock. The sync's own
  transaction budget and portfolio matching are preserved.
- The wait policy extends the proposed ADR-0008. A separate ADR is not
  applicable because the ownership rule, transaction boundary, and lock
  protocol remain the same.

## Validations executed

- `pnpm format:check` → `All matched files use Prettier code style!`.
- `pnpm verify` → 354 unit tests and 3 architecture tests passed. Strict
  OpenSpec reported `Totals: 21 passed, 0 failed (21 items)`. Typecheck,
  lint, generated OpenAPI and agent skills checks exited 0.
- `pnpm build` → `pnpm typecheck && tsc -p tsconfig.build.json` exited 0.
- `pnpm test:coverage` → 354 tests passed with 95.56% statements,
  94.69% branches, 93.87% functions and 95.43% lines.
- `pnpm test:integration` → `Test Files 22 passed (22)`,
  `Tests 210 passed (210)`, using disposable PostgreSQL and a simulated ERP.
- `pnpm exec openspec validate bound-seller-registration-wait --strict` →
  `Change 'bound-seller-registration-wait' is valid`.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-03-bound-seller-registration-wait/proposal.md)
- [Specification delta](../../openspec/changes/archive/2026-12-03-bound-seller-registration-wait/specs/customer-portfolio/spec.md)
- [Design](../../openspec/changes/archive/2026-12-03-bound-seller-registration-wait/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-03-bound-seller-registration-wait/tasks.md)
- [ADR-0008](../adr/0008-customer-portfolio-authorization.md)
- [Portfolio change summary](link-customer-seller-portfolio.md)

## Usage

When seller registration reports temporary portfolio contention, submit the
same registration form again after the current sync write finishes.

## Implementation notes

The deadline applies to acquiring the advisory lock. The PostgreSQL
`55P03` from that specific acquisition is translated after rollback. Other
database errors retain their existing handling.
