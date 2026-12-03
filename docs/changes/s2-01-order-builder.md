---
change_id: s2-01-order-builder
date: 2026-12-03
status: in-progress
owners: [João]
tags: [orders, catalog, credit, portfolio]
related_adrs: [ADR-0009]
openspec_change: openspec/changes/archive/2026-12-03-s2-01-order-builder/
---

# Build and persist order drafts

[The manager draft change](allow-manager-order-drafts.md) extends this
contract to managers and permits drafts with an empty seller assignment.

## Objective

Allow sellers to build and resume saved drafts for customers in their portfolio.
Give the credit decision and ERP submission work a common draft identity and
a durable price snapshot.

## Change made

Added the order and active-product endpoints, validated with Zod and documented
in generated OpenAPI. Draft creation uses the seller's attempt UUID as the
order ID. Item replacement saves the complete new set and the total while the
order row is locked. An existing product line keeps its saved price. The order
response uses the existing available-credit calculation over synchronized
receivables.

## Resulting behavior

- An authorized seller can create multiple independent drafts for one customer.
  Retrying the same authorized creation returns the original ID.
- The seller can list and reopen only drafts they own for customers in their
  current portfolio. Inaccessible resources return a generic `404`.
- An authorized order that has left `DRAFT` returns `409` when opened or edited.
- The catalog search returns active products by code or description. Saves
  accept up to 50 distinct products with positive integer quantities and
  preserve the saved order when validation fails.
- The server calculates the amount in cents and returns available credit with
  the draft. An over-credit draft can be saved.

## Impact

- Five seller-only operations are documented under `/api/v1/orders` and
  `/api/v1/products`. Existing order, product and customer tables support the
  feature without a migration.
- Real portfolios rely on the seller assignment supplied by the portfolio
  reconciliation merged in PR #18. The local browser validation used explicit
  links in a disposable database.
- S2-04 owns credit enforcement. S2-06 owns the ERP send and must coordinate the
  transition out of `DRAFT` on the same order row.
- ADR-0009 records the draft identity and edit-to-send boundary for S2-04
  and S2-06.

## Validations executed

Initial consolidation before integrating the current `develop` branch:

- `pnpm format:check` → `All matched files use Prettier code style!`.
- `pnpm verify` → 347 unit tests and 3 architecture tests passed. Strict
  OpenSpec reported `Totals: 20 passed, 0 failed (20 items)`. Typecheck, lint,
  generated OpenAPI and agent skills passed.
- `pnpm build` → `pnpm typecheck && tsc -p tsconfig.build.json` exited 0.
- `pnpm test:coverage` → 347 unit tests passed. The configured shared-code
  scope reached 95.69% statements, 95.04% branches, 93.33% functions and
  95.55% lines.
- `pnpm test:integration` → `Test Files 20 passed (20)`,
  `Tests 246 passed (246)`. The suite used disposable PostgreSQL and a
  simulated ERP.
- `pnpm exec openspec validate s2-01-order-builder --strict` →
  `Change 's2-01-order-builder' is valid`.
- The local Chromium flow used the real application and PostgreSQL. It saved
  one line with quantity 3 and total 3750 cents against 3000 cents of available
  credit. The order persisted after reload and another seller received `404`.

Publication validation on `develop` at `e870e1d` (including PR #18):

- `pnpm format:check` and `pnpm build` exited 0.
- `pnpm verify` passed 368 unit tests, 3 architecture tests and 22 strict
  OpenSpec validations. The generated OpenAPI check passed.
- `pnpm test:coverage` passed with 95.93% line coverage in the configured scope.
- `pnpm test:integration` passed 259 tests across 24 files.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-03-s2-01-order-builder/proposal.md)
- [Orders specification](../../openspec/specs/orders/spec.md)
- [S2-01 specification delta](../../openspec/changes/archive/2026-12-03-s2-01-order-builder/specs/orders/spec.md)
- [Design and HTTP contract](../../openspec/changes/archive/2026-12-03-s2-01-order-builder/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-03-s2-01-order-builder/tasks.md)
- [Generated OpenAPI](../../openapi.json)
- [ADR-0009 — Draft order identity and edit-to-send boundary](../adr/0009-draft-order-identity-and-edit-to-send-boundary.md)

## Usage

Use the web entry URL from a linked customer record. The order ID returned
from creation also opens its editor directly.

## Implementation notes

Available credit is the stored limit minus unpaid synchronized receivables,
including open and overdue titles. Paid titles are excluded. The result can
be negative. ERP verification at submission belongs to S2-06.
