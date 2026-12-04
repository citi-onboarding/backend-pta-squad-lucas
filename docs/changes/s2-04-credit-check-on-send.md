---
change_id: s2-04-credit-check-on-send
date: 2026-12-03
status: in-progress
owners: [João]
tags: [orders, credit, erp]
related_adrs: [ADR-0011]
openspec_change: openspec/changes/archive/2026-12-03-s2-04-credit-check-on-send/
---

# Check the credit of a draft on request

## Objective

Answer whether a draft may be sent, and why not, with current ERP data at the
moment of sending.

## Change made

`GET /api/v1/orders/{id}/credit-check?source=cache|erp` was added, with `cache`
as the default. `checkCredit(order, source)` and `evaluateCredit` live in
`src/modules/orders/credit-check.ts`; `createCreditCheck(erp)` injects the ERP
client. The ERP reading stays in `orders.erp-credit.ts`.

## Resulting behavior

- The answer is `allowed`, `customer-not-active`, `insufficient-credit` with
  total, available credit and excess, or `unavailable`.
- `erp` follows the current ERP customer and titles even when the synchronized
  copy differs.
- An ERP read that cannot be completed answers `200` with `unavailable`.
- Access and editability are those of a draft read and are verified before the
  ERP is contacted.
- A check changes neither the order nor the synchronized data.

## Impact

- One new operation; `openapi.json` was regenerated. Existing responses are
  unchanged.
- No database migration and no new environment variable.
- An `erp` check consumes ERP quota and follows the client's retry policy, so it
  can take long.
- Deploy the backend before the web build that calls the endpoint.
- ADR evaluation: ADR-0011 (proposed) already covers the decision and was
  revised to include the read-only exposure.

## Validations executed

- `pnpm format:check` → `All matched files use Prettier code style!`.
- `pnpm verify` → 405 unit tests and 3 architecture tests passed; OpenSpec
  `Totals: 23 passed, 0 failed (23 items)`; exit 0.
- `pnpm test:coverage` → 405 tests passed; 96.05% statements, 94.69% branches,
  95.91% functions, 95.93% lines in the configured scope.
- `pnpm test:integration` → 24 test files and 313 tests passed.
- `pnpm build` → exited 0.
- `pnpm exec openspec validate --all --strict` →
  `Totals: 23 passed, 0 failed (23 items)`.
- `pnpm test:container` → not run: no migration, health check or Docker change.
- Local run with the real API, disposable PostgreSQL and a simulated ERP over
  local HTTPS: confirmed credit, block by a new ERP title, block by a status
  changed only in the ERP while the database stayed `ACTIVE`, unavailability and
  retry. The database was unchanged by the checks. The real ERP was never
  called.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-03-s2-04-credit-check-on-send/proposal.md)
- [Specification delta](../../openspec/changes/archive/2026-12-03-s2-04-credit-check-on-send/specs/orders/spec.md)
- [Design](../../openspec/changes/archive/2026-12-03-s2-04-credit-check-on-send/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-03-s2-04-credit-check-on-send/tasks.md)
- [ADR-0011](../adr/0011-authorize-submission-on-completed-erp-credit-check.md)
- [Generated OpenAPI](../../openapi.json)

## Usage

Send an authenticated seller or manager request to
`GET /api/v1/orders/{id}/credit-check?source=erp`.

## Implementation notes

- An `allowed` answer does not reserve credit. S2-06 must check again on submit.
- The ERP only exposes receivables issued from 2026-10-01 onward.
- The check was not run against the real ERP.
