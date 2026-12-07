---
change_id: s2-09-my-orders
date: 2026-12-05
status: in-progress
owners: [Benja]
tags: [orders, tracking, access-control]
related_adrs: [ADR-0015]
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
`seller_id` is the user. For a `SELLER`, the customer must also be in the
seller's current portfolio (ADR-0015). The list uses keyset pagination over creation time and
ID. The cursor is an unsigned position that grants no access. The detail reads
the order, items and history in one repeatable-read transaction.

The module's `404` and its order item query moved to `not-found.ts` and
`order-items-query.ts`, shared with the draft and submission code without
changing their behavior.

## Resulting behavior

- A `SELLER` or `MANAGER` receives only the orders that belong to them. `FINANCE`
  and `ADMIN` receive `403`; a request without a session receives `401`.
- An order of another user answers the same `404` as a missing one.
- After a customer moves to another portfolio, the former seller no longer lists
  or reads the orders they created for it, and the new seller does not see them
  here either. A manager keeps their own orders.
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
- Database: one additive migration,
  `20261206120000_s2_09_order_tracking_index`, creates an index on
  `orders (created_by_id, created_at DESC, id DESC)` (design D8). No data
  changes.
- Access: tracking follows authorship within the seller's current portfolio,
  while the draft and submission routes follow the portfolio alone (ADR-0009,
  ADR-0010, ADR-0015). The two screens differ for a manager draft assigned to a
  seller, which is in the seller's drafts but not in "Meus pedidos".
- Web: the "Meus pedidos" screen depends on these routes. Every order a seller
  sees there can also be read through the draft routes.
- Rollback: restore the previous API binary; the index may stay.

## Validations executed

### After the correction review

Run on 2026-12-06, Windows, on branch `S2-09-review-fixes` (merge `87d09d2` of
`develop` with backend PR #27, plus the tasks 6 fixes), Node 24.15.0.

- `prettier --check --end-of-line auto .` → passed.
- `pnpm typecheck`, `pnpm lint` → exit 0.
- `pnpm test:coverage --maxWorkers=2` → 720 passed in 59 files; 97.79%
  statements, 95.5% branches, 98.43% functions, 97.71% lines.
- `pnpm test:architecture` → 3 passed. `pnpm spec:validate` → 27 of 27.
  `pnpm skills:check` → passed. `pnpm build` → exit 0.
- `openapi.json`: regenerated with no change ignoring line endings; the check
  reports stale on this CRLF checkout only.
- Integration: `create-app-order-tracking.integration.test.ts` → 49 passed with
  the migration applied; draft and send files → 207 passed.
- `pnpm test:container` → migrations applied, including the new one; smoke test
  passed.
- Red: the former seller still listed the order after a move, with and without a
  recorded creator (`expected [ Array(1) ] to deeply equal []`); 47 passed.
- Green: two existing tests changed only their setup, because the new rule hides
  a seller's order for a customer outside their portfolio: the recorded-creator
  test and the cursor test now use a customer of the creator's portfolio.
- The whole integration suite was not run again; CI is the reference.

### Before the correction review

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
- `pnpm test:container` → Not applicable at the time: no migration, health check
  or runtime delivery change.

## Related artifacts

- [Proposal](../../openspec/changes/s2-09-my-orders/proposal.md)
- [Order tracking specification](../../openspec/changes/s2-09-my-orders/specs/order-tracking/spec.md)
- [Design](../../openspec/changes/s2-09-my-orders/design.md)
- [Tasks](../../openspec/changes/s2-09-my-orders/tasks.md)
- [OpenAPI](../../openapi.json)
- [ADR-0015: Order tracking follows authorship within the current portfolio](../adr/0015-order-tracking-authorship-within-portfolio.md)

## Usage

List with `GET /api/v1/orders/mine`, optionally with `customerId` and `status`.
While `nextCursor` is not `null`, send it as `cursor` with the same filters.
Open one order with `GET /api/v1/orders/mine/{id}`.

## Implementation notes

- An order saved before the creator was recorded is attributed through
  `seller_id`, which dispatch rewrites with the current portfolio seller, and a
  seller sees it only while the customer is in their portfolio.
- Orders saved before the status history existed can return an empty history.
- History shows the actor's current name, not the name at the time of the change.
- The test for the history sequence tie-break relies on PostgreSQL returning tied
  rows in insertion order. An index plan could hide a removed tie-break.
- Decision Q1 was reversed in review on 2026-12-06: after a portfolio move, only
  the portfolio owner sees the customer.
