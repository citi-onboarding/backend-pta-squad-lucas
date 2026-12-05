---
change_id: s2-09-my-orders
date: 2026-12-05
status: in-progress
owners: [Benja]
tags: [orders, tracking, access-control]
related_adrs: []
openspec_change: openspec/changes/s2-09-my-orders/
---

# Follow the orders a user created

## Objective

Give a seller or a manager one place to follow the orders they created, with
filters, each order's items and its status history with who made each change
(F09, RN-08, RN-12).

## Change made

Two read-only routes in the `orders` module, `GET /api/v1/orders/mine` and
`GET /api/v1/orders/mine/{id}`, with their own schemas, service and Prisma
repository. They are registered before the `/{id}` routes, so `mine` is never
read as an order ID.

One ownership predicate, built from the session, is part of every query:
`created_by_id` is the user, or the order has no recorded creator and
`seller_id` is the user. The list uses keyset pagination over creation time and
ID. The cursor is an unsigned position that grants no access. The detail reads
the order, items and history in one repeatable-read transaction.

The module's `404` and its order item query moved to `not-found.ts` and
`order-items-query.ts`, shared with the draft and submission code without
changing their behavior.

## Resulting behavior

- A `SELLER` or `MANAGER` receives only the orders that belong to them. `FINANCE`
  and `ADMIN` receive `403`; a request without a session receives `401`.
- An order of another user answers the same `404` as a missing one.
- The list holds every status, newest first, 20 per page, with optional
  `customerId` and `status` filters and `nextCursor`.
- Each listed order shows its customer, creation time, total (the ERP total once
  accepted, otherwise the saved total) and ERP order number.
- The detail adds the saved and ERP totals, the items by product code and the
  status history, oldest first, each entry with time, previous and next status,
  reason code and the actor's ID and current name.
- An unknown query parameter, an invalid filter, a malformed ID or a malformed
  cursor answers `400`. A cursor dated in year `0000` is malformed.

## Impact

- API: additive. `openapi.json` gains two paths and three component schemas and
  changes no existing path or schema. `git diff --patience` or `--histogram`
  shows 839 added and 0 removed lines; the default algorithm pairs unrelated
  lines and shows deletions that are not there.
- Database: no migration and no new index. The creator branch of the predicate
  scans `orders` (design D8).
- Access: tracking follows authorship, while the draft and submission routes keep
  following the customer portfolio (ADR-0009, ADR-0010). The two screens differ
  for a manager draft assigned to a seller and for a customer that moved.
- Web: the "Meus pedidos" screen depends on these routes and must not offer the
  editor link when the draft read answers `404`.
- Rollback: restore the previous API binary. No data changes.

## Validations executed

Run on branch `S2-09-my-orders`, based on `develop` at `9dc10f1`, with Node
24.22.1 (the repository asks for Node 22).

- `pnpm format:check --end-of-line auto` →
  `All matched files use Prettier code style!`.
- `pnpm verify` → `Tests 711 passed (711)` in 57 files, `Tests 3 passed (3)` for
  the architecture gate, `Totals: 26 passed, 0 failed (26 items)`. Typecheck,
  lint, OpenAPI consistency and the skills check exited 0.
- `pnpm test:coverage` → 711 tests passed; 97.79% statements, 95.5% branches,
  98.43% functions, 97.71% lines.
- `pnpm build` → exit 0.
- `pnpm test:integration`, in three shards → 536 tests passed in 32 files.
  - `--shard=1/3` → 105 passed in 11 files.
  - `--shard=2/3` → 159 passed in 11 files.
  - `--shard=3/3` → 272 passed in 10 files. The first run of this shard was
    interrupted and was run again.
- The shards ran before the year `0000` cursor fix, which added one test. After
  the fix, `create-app-order-tracking.integration.test.ts` → 47 passed, and the
  draft and send integration files → 207 passed. The whole suite was not run
  again.
- `pnpm exec openspec validate s2-09-my-orders --strict --no-interactive` →
  `Change 's2-09-my-orders' is valid`.
- `pnpm test:container` → Not applicable: no migration, health check or runtime
  delivery change.

## Related artifacts

- [Proposal](../../openspec/changes/s2-09-my-orders/proposal.md)
- [Order tracking specification](../../openspec/changes/s2-09-my-orders/specs/order-tracking/spec.md)
- [Design](../../openspec/changes/s2-09-my-orders/design.md)
- [Tasks](../../openspec/changes/s2-09-my-orders/tasks.md)
- [OpenAPI](../../openapi.json)
- ADR: Not applicable. The authorship scope is a second access rule for orders,
  next to the portfolio rule of ADR-0010, but no ADR is written in this change
  (design D9). If the squad lead asks for one, it can be recorded as "Order
  tracking follows authorship, not the portfolio", referencing ADR-0009 and
  ADR-0010 without superseding them.

## Usage

List with `GET /api/v1/orders/mine`, optionally with `customerId` and `status`.
While `nextCursor` is not `null`, send it as `cursor` with the same filters.
Open one order with `GET /api/v1/orders/mine/{id}`.

## Implementation notes

- An order saved before the creator was recorded is attributed through
  `seller_id`, which dispatch rewrites with the current portfolio seller. Such an
  order sent after a portfolio move belongs to the seller who sent it.
- Orders saved before the status history existed can return an empty history.
- History shows the actor's current name, not the name at the time of the change.
- The test for the history sequence tie-break relies on PostgreSQL returning tied
  rows in insertion order. An index plan could hide a removed tie-break.
- If `orders` grows, add an index on `(created_by_id, created_at DESC, id DESC)`
  in its own change.
