---
change_id: s2-04-order-credit-block
date: 2026-12-03
status: in-progress
owners: [João]
tags: [orders, credit, erp]
related_adrs: [ADR-0009, ADR-0010, ADR-0011]
openspec_change: openspec/changes/archive/2026-12-03-s2-04-order-credit-block/
---

# Block order drafts by customer credit

## Objective

Tell sellers and managers whether a saved draft passes the credit rule, and
give the submission work the same rule against current ERP data.

## Change made

Draft reads and item replacements now return a required `creditDecision`,
computed by one `evaluateCredit` rule from the same snapshot as the total and
the available credit. A backend-only `checkCredit(order, "erp")` applies that
rule to the current ERP customer and receivables, using an ERP client injected
by the application composition. The ERP reading lives in
`src/modules/orders/orders.erp-credit.ts`.

## Resulting behavior

- A customer that is not `ACTIVE` yields `customer-not-active` with its status,
  whatever the amounts are.
- An active customer's total at or below the available credit yields `allowed`.
  A higher total yields `insufficient-credit` with `excessCents`.
- The decision does not depend on the actor or on the recorded seller. A
  seller receives it for every draft of a customer in their current portfolio,
  and a manager for any draft. Access and editability are checked first, and
  refusals carry no credit data.
- A blocked draft can still be saved and stays in `DRAFT`.
- `checkCredit` blocks a non-active ERP customer without reading receivables.
  It answers `unavailable`, which does not authorize submission, when the ERP
  data cannot be obtained, is invalid or is incomplete.

## Impact

- `GET /api/v1/orders/{id}` and `PUT /api/v1/orders/{id}/items` add the
  required `creditDecision` property. `openapi.json` was regenerated.
- No database migration and no new environment variable.
- Deploy the backend before the web build, which requires the new property. To
  roll back, restore the earlier web build before the backend.
- Draft operations use synchronized data and do not contact the ERP.
- ADR evaluation: the change sets a durable contract and a safety invariant for
  S2-06, recorded in the proposed ADR-0011.

## Validations executed

Run after rebasing onto `develop` at `c0ae116`:

- `pnpm format:check` → `All matched files use Prettier code style!`.
- `pnpm verify` → 401 unit tests and 3 architecture tests passed; OpenSpec
  `Totals: 23 passed, 0 failed (23 items)`; typecheck, lint, OpenAPI and skills
  checks exited 0.
- `pnpm test:coverage` → 401 tests passed; 96.05% statements, 94.69% branches,
  95.91% functions, 95.93% lines in the configured scope.
- `pnpm test:integration` → 24 test files and 296 tests passed, on disposable
  PostgreSQL.
- `pnpm build` → exited 0.
- `pnpm exec openspec validate s2-04-order-credit-block --strict` →
  `Change 's2-04-order-credit-block' is valid`.
- `pnpm test:container` → not run: the change adds no migration, health check or
  Docker change.
- Local run with the real API, disposable PostgreSQL and fictional fixtures:
  seller and manager sessions saw release, amount block and status block. A
  manager draft recorded the portfolio seller, who opened and corrected it. A
  manager draft for a customer without a seller stayed unassigned, and a seller
  outside that portfolio got `404`. All orders stayed in `DRAFT`. `checkCredit`
  was called separately over a simulated ERP transport. The real ERP was never
  called.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-03-s2-04-order-credit-block/proposal.md)
- [Specification delta](../../openspec/changes/archive/2026-12-03-s2-04-order-credit-block/specs/orders/spec.md)
- [Design](../../openspec/changes/archive/2026-12-03-s2-04-order-credit-block/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-03-s2-04-order-credit-block/tasks.md)
- [Consolidated orders specification](../../openspec/specs/orders/spec.md)
- [ADR-0009](../adr/0009-draft-order-identity-and-edit-to-send-boundary.md)
- [ADR-0010](../adr/0010-separate-draft-authorship-from-seller-assignment.md)
- [ADR-0011](../adr/0011-authorize-submission-on-completed-erp-credit-check.md)
- [Generated OpenAPI](../../openapi.json)

## Usage

Read or save a draft to obtain its decision. The on-request check and its
endpoint are described in
[s2-04-credit-check-on-send](s2-04-credit-check-on-send.md).

## Implementation notes

- ERP history limit: the ERP only exposes receivables issued from 2026-10-01
  onward, so older unpaid titles can be missing from the available credit.
- Handoff to S2-06: pass the total that will actually be submitted; only
  `allowed` authorizes. `insufficient-credit` carries `totalCents`,
  `availableCreditCents` and `excessCents`; `customer-not-active` carries the
  status; `unavailable` is not a business block. S2-06 owns the submission, the
  price snapshot, the coordination with concurrent edits on the order row
  (ADR-0009), order transitions and history. It must also use the customer's
  current portfolio seller, or reassign the order, before submission
  (ADR-0010).
- The check follows the ERP client's retry policy, so it can take long inside a
  request. A customer with more than 100 pages of titles is `unavailable`.
- A repeated title number makes the check `unavailable`. Page reads are still
  not a snapshot: a change in the ERP during a read is only detected through
  the page number, the announced total or a repeated title.
