---
change_id: allow-manager-order-drafts
date: 2026-12-03
status: in-progress
owners: [João]
tags: [orders, drafts, managers, authorization, portfolio]
related_adrs: [ADR-0009, ADR-0010]
openspec_change: openspec/changes/archive/2026-12-03-allow-manager-order-drafts/
---

# Allow managers to build order drafts

## Objective

Let managers start drafts for active customers and continue saved drafts. A
draft started by a manager can be saved with an empty seller assignment.

## Change made

The order and catalog operations authorize sellers and managers. The database
records the authenticated creator separately from the assigned seller. The
forward migration makes `orders.seller_id` nullable and adds `created_by_id`.
The API reports an empty assignment as `sellerId: null` in draft detail and
item-save responses. OpenAPI is generated from that response schema.

## Resulting behavior

- A manager can create drafts for any active customer, including a customer
  whose portfolio has no seller. The new draft has no assigned seller.
- A manager can list, reopen and edit saved drafts, including seller-assigned
  drafts. Editing preserves the assignment and requires the order to be in
  `DRAFT`.
- A seller can access their assigned drafts in their current portfolio. An
  unassigned draft is absent from the seller's list and a direct open returns
  the generic `404`.
- Retrying with the same authenticated creator, customer and UUID returns the
  original draft ID. Reuse of another actor's UUID returns a generic conflict.

## Impact

- Migration `20261203120000_s2_01_manager_order_drafts` keeps existing seller
  references and leaves the creator field empty on earlier rows. The seller
  foreign key keeps its restrictive deletion rule.
- Draft URLs and request bodies stay the same. Consumers that require a seller
  UUID must accept `null` in detail and item-save responses.
- S2-04 can use the draft total and synchronized customer credit when a
  seller is unassigned. The release of unassigned orders to the ERP belongs to
  S2-06.

## Validations executed

- `pnpm format:check` reported `All matched files use Prettier code style!`.
- `pnpm verify` passed 368 unit tests, 3 architecture tests, and 23 strict
  OpenSpec validations. Typecheck, lint, generated OpenAPI and skill checks
  passed in the same run.
- `pnpm build` exited 0.
- `pnpm test:coverage` passed with 96.05% statements, 94.69% branches, 95.91%
  functions and 95.93% lines in its configured scope.
- `pnpm test:integration` passed 284 tests in 24 files.
- `pnpm test:container` applied all seven migrations and reported
  `Production container smoke test passed.`.
- `pnpm exec openspec validate allow-manager-order-drafts --strict --no-interactive`
  reported that the change was valid.
- The real Chromium flow against the API and disposable PostgreSQL returned
  `201` for a manager's unassigned draft, preserved its saved quantity after
  a reload, kept the seller assigned when the manager edited another draft,
  and returned `404` to a seller attempting to open the unassigned draft.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-03-allow-manager-order-drafts/proposal.md)
- [Order specification](../../openspec/specs/orders/spec.md)
- [Order storage specification](../../openspec/specs/order-state-storage/spec.md)
- [Order specification delta](../../openspec/changes/archive/2026-12-03-allow-manager-order-drafts/specs/orders/spec.md)
- [Order storage specification delta](../../openspec/changes/archive/2026-12-03-allow-manager-order-drafts/specs/order-state-storage/spec.md)
- [Design](../../openspec/changes/archive/2026-12-03-allow-manager-order-drafts/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-03-allow-manager-order-drafts/tasks.md)
- [ADR-0009 — Draft identity and edit-to-send boundary](../adr/0009-draft-order-identity-and-edit-to-send-boundary.md)
- [ADR-0010 — Separate draft authorship from seller assignment](../adr/0010-separate-draft-authorship-from-seller-assignment.md)

## Usage

Apply the forward migration before starting the new backend. Use a compatible
web build to expose the manager routes. A manager can start from the draft
selector for an active customer.

## Implementation notes

The role guard supplies the creator from the session. Existing drafts without
a recorded creator use their seller for replay. Draft writes still verify
status under the order row lock. Keep a nullable-compatible backend and schema
while unassigned drafts exist, including during rollback.
