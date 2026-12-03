---
change_id: assign-manager-drafts-to-portfolio-seller
date: 2026-12-03
status: in-progress
owners: [Lucas]
tags: [orders, drafts, managers, portfolio, authorization]
related_adrs: [ADR-0010]
openspec_change: openspec/changes/archive/2026-12-03-assign-manager-drafts-to-portfolio-seller/
---

# Assign manager drafts to the portfolio seller

## Objective

Apply the requirement owner's decision: an order built by a manager belongs to
the seller of the customer's portfolio, and a seller works with every draft of
the customers currently in their portfolio.

## Change made

A manager-created draft records the customer's portfolio seller, read during
the access check of the same request. Seller access to listing, reading and
editing drafts depends only on the customer's current portfolio seller. The
draft list no longer filters by the seller recorded on the order. No migration
is added; the nullable `seller_id` and `created_by_id` columns from
`allow-manager-order-drafts` are reused.

## Resulting behavior

- A manager draft for a customer with a portfolio seller is stored and
  returned with that seller as `sellerId`.
- A manager draft for a customer without a portfolio seller is stored and
  returned with `sellerId: null`.
- The portfolio seller lists, reads and edits every draft of the customer,
  including manager drafts, unassigned drafts and drafts recorded for a
  previous seller.
- After a portfolio move, the new seller continues the customer's drafts and
  the previous seller receives the generic `404`.
- Seller drafts, manager access, replay identity, item rules and status rules
  are unchanged.

## Impact

- API paths, request bodies and response schemas are unchanged; `openapi.json`
  is unchanged.
- The web builder keeps working: it already accepts a nullable seller ID. Its
  end-to-end scenario for a seller who cannot see an unassigned draft must be
  aligned with the new access rule.
- The seller recorded on an order is not reassigned on a portfolio move. S2-06
  must use the current portfolio seller, or reassign the order, before ERP
  submission.

## Validations executed

- `pnpm exec openspec validate assign-manager-drafts-to-portfolio-seller --strict --no-interactive`: `Change 'assign-manager-drafts-to-portfolio-seller' is valid`.
- Red: the orders integration suite reported 3 expected failures and 68 passes.
- Green and Refactor: `create-app-orders.integration.test.ts` passed 71 of 71.
- `pnpm exec prettier --check . --end-of-line auto`: all files formatted. Plain
  `pnpm format:check` fails on this Windows working copy only because of CRLF.
- `pnpm verify`: typecheck, lint, 368 unit tests, 3 architecture tests and 23
  strict OpenSpec validations passed. `openapi:check` reported a stale file
  because of CRLF only; regenerating produced no content difference
  (`git diff --ignore-cr-at-eol` empty). `pnpm skills:check` passed on its own.
- `pnpm test:coverage`: 368 tests, 96.05% statements, 94.69% branches, 95.91%
  functions, 95.93% lines.
- `pnpm build`: exit code 0.
- Integration (orders and portfolio): `create-app-orders`,
  `create-app-customer-portfolio`, `create-app-customer-portfolio-concurrency`,
  `erp-sync-portfolio` and `order-state-storage` passed 92 of 92. The full
  `pnpm test:integration` was not run locally to limit memory use; CI covers it.
- `pnpm test:container`: Not applicable, no migration or delivery change.

## Related artifacts

- Proposal: `openspec/changes/archive/2026-12-03-assign-manager-drafts-to-portfolio-seller/proposal.md`
- Design: `openspec/changes/archive/2026-12-03-assign-manager-drafts-to-portfolio-seller/design.md`
- Specification: `openspec/changes/archive/2026-12-03-assign-manager-drafts-to-portfolio-seller/specs/orders/spec.md`
- Tasks: `openspec/changes/archive/2026-12-03-assign-manager-drafts-to-portfolio-seller/tasks.md`
- ADR: [ADR-0010](../adr/0010-separate-draft-authorship-from-seller-assignment.md)

## Usage

Not applicable. The existing `/api/v1/orders` operations apply the new rule.

## Implementation notes

- A draft created unassigned stays unassigned after the customer later gets a
  portfolio seller; that seller still reaches it through the portfolio.
