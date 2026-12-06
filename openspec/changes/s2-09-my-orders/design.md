## Context

See `proposal.md` for motivation and scope, and `specs/order-tracking/spec.md` for the behavior.

Current state that shapes the approach:

- **Order routes.** `src/modules/orders/orders.router.ts` mounts every order route under `/api/v1/orders` behind `requireRole("SELLER", "MANAGER")` (`router.use(accessGuard)` in `src/app/create-app.ts`). Registered `GET` routes, in order: `/:id/send`, `/` (draft list), `/:id` (draft read), `/:id/credit-check`. Every `:id` is parsed with `z.uuid()`, so a non-UUID segment answers `400`.
- **Existing draft list.** `GET /api/v1/orders?customerId=<uuid>&status=DRAFT` (`listDraftsQuerySchema` requires both, `status` as the literal `DRAFT`). It checks portfolio access to the customer and returns `{ orders: [{ id, customerId, status, totalCents, updatedAt }] }`. The draft read `GET /api/v1/orders/:id` answers `409 order-not-editable` for any order outside `DRAFT`, so it cannot serve as the detail of a sent order.
- **Authorship and assignment (ADR-0010).** `orders.created_by_id` is nullable: empty on orders saved before S2-01 manager drafts recorded it. `orders.seller_id` is nullable: a manager draft is assigned to the customer's portfolio seller, or to nobody. Every new order records its creator (`OrdersService.createDraft`). Replay already treats `createdById ?? sellerId` as the creator (`isReplay`: "Orders saved without a creator were created by their seller"). S2-06 overwrites `seller_id` with the customer's current portfolio seller when it dispatches (`order-send.service.ts`, the marker step).
- **Portfolio-based access (ADR-0009, ADR-0010).** Every existing order read, edit and the submission status read let a `MANAGER` reach any order and a `SELLER` reach every order of the customers currently in their portfolio, whoever created it. A portfolio move hands drafts to the new seller.
- **Status history (S2-06).** `order_status_history` has `occurred_at TIMESTAMP(3)`, an autoincrement `sequence` to break ties, `previous_status` (null on the initial entry), `next_status`, `reason`, `actor_id` and the optional acceptance amounts. `actor_id` is `NOT NULL` with a foreign key to `users` (`ON DELETE RESTRICT`), and `users.name` is `NOT NULL`. A new draft gets its initial `DRAFT` entry in the same write; orders created before S2-06 have no entry until their next transition. `GET /api/v1/orders/:id/send` already returns the history with `actorId` only, ordered by `occurred_at`, then `sequence`.
- **Indexes.** `orders` has indexes on `customer_id` and `seller_id`, none on `created_by_id` or `created_at`. `order_status_history` has `(order_id, occurred_at, sequence)`.
- **Style reference.** The S2-02 `customers` module (`src/modules/customers`, branch `S2-02-customer-search`, not yet merged into `develop`) builds the scope once from the session, puts it in every `where` before the `take`, uses strict query schemas so no parameter can choose the scope, shares one `404`, and validates every response with `serialize`.

## Goals / Non-Goals

**Goals:**

- Two read-only routes inside the `orders` module, with no import from another module and no change to any existing route, schema or OpenAPI path.
- One ownership predicate, built from the session and part of every database query of the feature, so the page limit and the `404` both apply after the scope.
- Deterministic ordering and pages that stay correct while the user keeps creating orders.
- One response schema per shape, used for validation and OpenAPI.

**Non-Goals:**

- Changing portfolio-based access of the draft and submission routes, or the meaning of `seller_id` and `created_by_id`.
- Backfilling `created_by_id` or a synthetic history for old orders.
- A data migration; the only schema change is the additive index of D8.
- A shared scope helper across modules.

## Decisions

### D1: Routes and how they avoid `/:id`

- **Choice:** `GET /api/v1/orders/mine` for the list and `GET /api/v1/orders/mine/:id` for the detail, registered in the orders router **before** `GET /:id/send`, `GET /:id` and `GET /:id/credit-check`.
- **Collision analysis:** Express 5 tries routes in registration order. If `/:id` came first, `GET /orders/mine` would reach the draft read and answer `400` ("mine" is not a UUID); registering `/mine` first fixes it, and an integration test pins it. `/mine/:id` has two segments, so it can only meet the two-segment routes `GET /:id/send` and `GET /:id/credit-check`: for a request to match both, the first segment would have to be both `mine` and a UUID, which is impossible, so no valid request is ambiguous. `GET /orders/mine/send` answers `400` (not a UUID) whatever the order. In OpenAPI, `/api/v1/orders/mine` and `/api/v1/orders/{id}` coexist: a concrete path matches before a templated one, and a UUID is never `mine`.
- **Rationale:** the path says that the scope is the session user, distinct from the portfolio-scoped draft routes, and leaves `GET /api/v1/orders` and `GET /api/v1/orders/:id` untouched (A1).
- **Alternatives rejected:** widening `GET /api/v1/orders` (its required `status=DRAFT` and portfolio-based access are relied on by the web drafts screen); `GET /api/v1/orders/:id/history` (portfolio or authorship would then differ between `/:id/history` and `/:id/send` on the same path family, and the detail needs items too); a new top-level `/api/v1/my-orders` (splits the orders resource across two prefixes); extending `GET /:id/send` (its contract is the submission flow and its access is the portfolio).

### D2: Code placement and wiring

- **Choice:** new files in `src/modules/orders/`: `order-tracking.schemas.ts`, `order-tracking.openapi.ts` (imported by `orders.openapi.ts`, so `scripts/generate-openapi.ts` needs no change), `order-tracking.service.ts` and `order-tracking.repository.ts`, plus `order-cursor.ts` for the cursor encoding and validation. The refactors added two files shared with the existing code: `not-found.ts` (the module's one `404`) and `order-items-query.ts` (the item query of the draft read and the tracking detail). `createOrdersRouter` receives an `OrderTrackingService` in its options, injected from `src/app/create-app.ts` with a `PrismaOrderTrackingRepository`. The routes inherit the router's `requireRole("SELLER", "MANAGER")`.
- **Rationale:** the feature reads only order tables, so it belongs to the `orders` module; modules must not import each other. A separate service keeps the behavior of `OrdersService` (drafts) and `OrderSendService` (submission) unchanged and respects one responsibility per service. The repository is an injected interface, as in the rest of the module.
- **Alternatives rejected:** a new module (would duplicate the order status enum and item schema, or import them from `orders`, which is forbidden); methods on `OrdersService` (mixes portfolio and authorship rules in one class).

### D3: Ownership predicate (A2)

- **Choice:** an order belongs to user `U` when `created_by_id = U`, or `created_by_id IS NULL AND seller_id = U`. Expressed in Prisma as `OR: [{ createdById: U }, { createdById: null, sellerId: U }]`, combined with `AND` with the filters and the cursor, before `take`. For a `SELLER`, the same `AND` also requires `customer.seller_id = U`, the portfolio rule of ADR-0008 (decision Q1, revised in review); a `MANAGER` reaches every customer, so the condition is not added. The detail uses the same predicate with the order ID (`findFirst`), and an absent row answers the shared `404` of the module ("The requested resource was not found."). ADR-0015 records the rule.
- **Rationale against ADR-0010:** ADR-0010 separates _who created_ an order (`createdById`, kept internal) from _who is commercially responsible_ (`sellerId`). "Orders the user created" is the first, so it is the scope. A manager draft is assigned to the customer's portfolio seller (or to nobody); with this predicate it stays in the manager's list and does not appear in the seller's list, while the seller keeps reaching it through the portfolio-based draft screen. The fallback reuses the rule replay already applies (`createdById ?? sellerId`): before managers could create drafts, only sellers created orders, and every seller draft started with the seller as its assignee, so for those rows the assigned seller is the creator. `createdById` is used only in the `where`, never returned, so ADR-0010's "keep the recorded creator internal" holds.
- **Alternatives rejected:** `created_by_id = U OR seller_id = U` (puts manager drafts and orders of moved customers in another person's list, which is not "orders I created" and weakens RN-08); portfolio-based access as on the draft routes (lists orders other sellers created, contrary to the task); authorship alone for sellers (the first version of this change: the former seller kept seeing a customer that moved away, against RN-08; reversed in review).

### D4: Ordering and pages (A7)

- **Choice:** `ORDER BY created_at DESC, id DESC`, page size 20, keyset pagination. The repository reads 21 rows; when the 21st exists, the response carries `nextCursor` built from the 20th row. The cursor is base64url of a JSON object `{ "createdAt": <ISO timestamp>, "id": <uuid> }`, decoded and validated by the query schema (a malformed value fails Zod and answers the standard `400` validation problem). The next page adds `OR: [{ createdAt: { lt: c.createdAt } }, { createdAt: c.createdAt, id: { lt: c.id } }]`. `created_at` is `TIMESTAMP(3)`, the same precision as a JavaScript `Date`, so the cursor round-trips exactly.
- **Rationale:** a new order always gets a later `created_at`, so it lands before any cursor and never shifts later pages. The tie-breaker makes the order total. The cursor carries a position only; scope and filters are reapplied on every request, so a cursor from another user or with other filters reveals nothing.
- **Testing note:** order IDs are text compared with the database collation. Ordering tests use distinct creation times; the tie tests use fixed IDs that differ only in their last digits, so every collation orders them the same way, and assert descending order on two reads and across the page boundary.
- **Alternatives rejected:** no limit (unbounded response as orders accumulate); a fixed limit without pages (older orders become unreachable); `page`/offset pagination (orders created while paging shift every later page, repeating orders); a cursor holding only the order ID (needs an extra read and must not disclose whether that ID exists or belongs to someone else); a signed cursor (it grants nothing, so tampering can only move the position within the user's own orders).

### D5: The total shown (A6)

- **Choice:** `totalCents` = `erp_total_cents` when present, otherwise `total_cents`. The detail also returns both raw values as `reviewedTotalCents` (the saved order total) and `erpTotalCents`, with the same names as the submission status read.
- **Rationale:** S2-06 decided that the ERP total is the final amount of an accepted order and keeps the reviewed total for comparison. `erp_total_cents` is set only on acceptance.
- **Alternative rejected:** always the saved total (shows a stale amount for orders the ERP accepted at a different price).

### D6: History entries and the actor's name (A5)

- **Choice:** the history is read with the order in the same query, ordered by `occurred_at ASC, sequence ASC` (the order already used by the submission status read and covered by the existing index). Each entry: `{ occurredAt, previousStatus, nextStatus, reason, actor: { id, name } }`. The name comes from `users.name` through the required `actor` relation of the history entry. No e-mail, role or acceptance amounts are returned.
- **Missing actor:** it cannot happen with the current schema: `actor_id` is `NOT NULL`, its foreign key is `ON DELETE RESTRICT`, `users.name` is `NOT NULL`, and no route deletes users. The contract therefore declares `actor` non-nullable. If a future change allows deleting or anonymizing users, that change must make `actor` nullable (`null` meaning "user no longer available") and update this contract; until then an inconsistent row would fail response validation and answer `500` without data, never a made-up name.
- **Current name, not a snapshot:** a renamed user shows the new name on old entries. The ID stays the same, so the web can tell entries apart.
- **Empty history:** an order without entries (saved before S2-06 and never changed since) returns `history: []`. The web shows it as "no recorded changes".
- **Alternatives rejected:** returning only `actorId` like the submission read (forces the web to resolve names through an admin-only route); storing the actor's name on each entry (a migration and a frozen name, for a display concern); synthesizing an initial `DRAFT` entry from `created_at` and `created_by_id` (invents an event, and the actor is unknown when `created_by_id` is empty).

### D7: Contract (Zod and OpenAPI)

```ts
// order-tracking.schemas.ts (shape, not final code)
const trackedCustomerSchema = z.strictObject({
  id: z.uuid(),
  erpId: z.string(),
  name: z.string(),
});

// Strict: no query parameter can choose the scope (RN-08).
export const orderTrackingQuerySchema = z.strictObject({
  customerId: z.uuid().optional(),
  status: orderStatusSchema.optional(), // from order-send.schemas.ts
  cursor: orderCursorSchema.optional(), // base64url JSON { createdAt, id }, validated after decoding
});

export const trackedOrderSummarySchema = z.strictObject({
  id: z.uuid(),
  status: orderStatusSchema,
  createdAt: z.iso.datetime(),
  customer: trackedCustomerSchema,
  totalCents: z.int(),
  erpOrderNumber: z.int().nullable(),
});

export const trackedOrderListSchema = z.strictObject({
  orders: z.array(trackedOrderSummarySchema),
  nextCursor: z.string().min(1).nullable(),
});

export const orderHistoryEntrySchema = z.strictObject({
  occurredAt: z.iso.datetime({ offset: true }),
  previousStatus: orderStatusSchema.nullable(),
  nextStatus: orderStatusSchema,
  reason: z.string().nullable(),
  actor: z.strictObject({ id: z.uuid(), name: z.string() }),
});

export const trackedOrderSchema = z.strictObject({
  ...trackedOrderSummarySchema.shape,
  updatedAt: z.iso.datetime(),
  reviewedTotalCents: z.int(),
  erpTotalCents: z.int().nullable(),
  items: z.array(draftItemSchema), // from orders.schemas.ts, the item shape the web already reads
  history: z.array(orderHistoryEntrySchema),
});
```

- Path params reuse `draftParamsSchema` (`{ id: z.uuid() }`). Responses go through the module's `serialize`, so a response that breaks its schema answers `500` without data.
- OpenAPI components: `TrackedOrderSummary`, `TrackedOrder`, `OrderHistoryEntry`. Paths: `GET /api/v1/orders/mine` (`200`, `400`, `401`, `403`, `500`) and `GET /api/v1/orders/mine/{id}` (`200`, `400`, `401`, `403`, `404`, `500`), tag `Orders`, the same `security` as the other order paths. `openapi.json` is regenerated with `pnpm openapi:generate`.
- Times are returned in UTC with an offset; the web shows date and time in `America/Recife` (ADR-0007). Items reuse the draft item shape, which includes `product.active`; the spec's item fields are a subset of it.

### D8: Index for the creator branch

- **Choice:** an additive index on `orders (created_by_id, created_at DESC, id DESC)`, which serves the creator branch in the list order. The `seller_id` index serves the fallback branch. Items and history are read only for one order, through their existing `order_id` indexes.
- **Migration:** `CREATE INDEX` only; no data change. Rollback drops the index; the previous binary does not depend on it.
- **Alternative rejected:** no index, as first written (a sequential scan of `orders` on every list request; dropped in review because the index is cheap and additive).

### D9: ADR for the tracking scope

The authorship scope is a second access rule for orders, next to the portfolio rule of ADR-0008 and ADR-0010, and the web relies on both. It is cross-cutting, so it is recorded in ADR-0015, "Order tracking follows authorship within the current portfolio", which references ADR-0008, ADR-0009 and ADR-0010 without superseding them.

## Assumptions

A1 to A9 were accepted as written on 2026-12-05. They are in the specs and go to the pull request description, for the squad lead to confirm in the review.

- **A1. Existing draft list unchanged.** `GET /api/v1/orders?customerId=&status=DRAFT` (both parameters required today) and `GET /api/v1/orders/:id` keep their contract and portfolio access. The new routes are `GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id`; D1 explains why they cannot collide with `/:id`.
- **A2. "Orders the user created".** `created_by_id` = session user; for orders without a recorded creator, `seller_id` = session user (D3). A manager draft assigned to a portfolio seller is the manager's order, not the seller's. Sellers and managers follow the same rule; a manager does not see the team's orders here.
- **A3. Every status listed, drafts included.** The `status` filter accepts any `OrderStatus`. A reason to exclude drafts by default would be clutter from abandoned empty drafts (total zero), and drafts already have their own screen per customer; the web can hide them with the filter instead, so they stay included.
- **A4. Same `404`.** An order that is not the user's answers exactly like a missing one, as in S2-02 and the draft routes.
- **A5. Actor shown by name.** `actor: { id, name }` from `users.name`, the user's current name. The actor can never be missing with the current schema (D6), so no placeholder is defined.
- **A6. Total shown.** The ERP total once the ERP accepted the order, otherwise the saved total (D5).
- **A7. Pages.** 20 orders per page, fixed, with an opaque keyset cursor and `nextCursor: null` on the last page (D4).
- **A8. Date shown and sorted.** The order's creation date and time (`createdAt`), newest first, ties by descending order ID. The history is oldest first.
- **A9. Filters.** `customerId` is a customer UUID (the web offers the customers of the user's own orders), not a name search; `status` takes one value. A customer without own orders, or unknown, gives an empty list, not `404`: the result contains only the user's own orders, so it reveals nothing about the customer.

## Conflicts between the task text and the code

- **K1.** The task describes the existing route as `GET /api/v1/orders?customerId=`; the code also requires `status=DRAFT` (`listDraftsQuerySchema`). A1 keeps it exactly as it is.
- **K2.** RN-08 is implemented today as a portfolio rule (ADR-0010): a seller reaches every draft of the customers in their portfolio, whoever created it, and loses drafts of a customer that moves away. "Meus pedidos" is authorship-based, so the two screens disagree in two cases: a manager draft assigned to seller A is in A's drafts screen but not in A's "Meus pedidos"; and an order a seller created for a customer that moved to another seller leaves the seller's "Meus pedidos" and is not added to the new seller's, who reaches it through the drafts screen. Decision Q1, revised in review, removes the case where a seller saw in "Meus pedidos" an order the draft read refused; decision Q2 keeps the first case.
- **K3.** The `created_by_id`-null fallback relies on `seller_id`, but S2-06 rewrites `seller_id` with the current portfolio seller on dispatch. An old order sent after a portfolio move is therefore attributed to the seller who sent it, not to the one who created it. This affects only orders created before S2-01 recorded the creator.
- **K4.** The task asks what to show when the actor is missing; the schema makes that impossible (D6).
- **K5.** The task points to the S2-02 customers module as the style reference; it is not in `develop` (branch `S2-02-customer-search`) and was read from that branch.

## Recorded decisions

Answers given on 2026-12-05 to the questions raised while writing this change. They go to the pull request with the assumptions.

- **Q1. Orders of a customer that moved (decided in review on 2026-12-06: removed).** When a customer moves to another portfolio, only the portfolio owner sees that customer (RN-08). The former seller no longer sees, in "Meus pedidos", the orders they created for it, and the new portfolio seller does not see them here either, because they did not create them; they reach the customer's drafts through the portfolio screens. Covered by the scenarios "Portfolio move removes the order from the former seller" and "Portfolio move of an order saved before the creator was recorded". The first answer (kept) was reversed by the reviewer.
- **Q2. Manager draft assigned to a seller (decided: not listed).** It does not appear in that seller's "Meus pedidos"; it stays the manager's order. Covered by the scenario "Manager draft assigned to a portfolio seller stays the manager's". Rejected: `created_by_id = U OR seller_id = U`, which no longer means "orders I created".
- **Q3. Customer filter (decided: UUID).** A customer UUID is enough in the backend; no text search by customer name or code.
- **Q4. Status filter (decided: one value).** One status per request; no list and no groups.
- **Q5. Price difference (decided: left out).** History entries do not carry the acceptance price difference; `GET /api/v1/orders/:id/send` already exposes it.

## Risks / Trade-offs

- **[Two access rules for the same orders]** Drafts and submission follow the portfolio; tracking follows authorship within the seller's current portfolio (K2). → Mitigation: both rules are written in the specs and in ADR-0015, and decisions Q1 and Q2 record them.
- **[Renamed users]** Old history entries show the current name. → The user ID is returned with it; a name snapshot would need a migration and is not requested.
- **[Old orders]** Orders saved before S2-06 have an empty history and may be attributed through K3. → Accepted; no backfill.

## Migration Plan

One additive migration creates the index of D8; it changes no data. Deployment adds two routes and their OpenAPI paths; rollback removes them, and the index may stay. The web screen depends on the new routes and is deployed after the backend.

## Test plan

All through the whole app with real sessions and PostgreSQL (Testcontainers), in a new `src/app/create-app-order-tracking.integration.test.ts` built like `create-app-orders.integration.test.ts` (`startTestDatabase`, `createApp` with a stubbed ERP sync service, bearer sessions created in the database, `TRUNCATE` before each test, data from `tests/support/data-factories.ts`). Orders are arranged directly in the database with chosen `createdById`, `sellerId`, `createdAt`, status, ERP number and totals, items and history entries, so tracking does not depend on the draft or send routes; one test creates a draft through `POST /api/v1/orders` to prove the real creation path is tracked. Legacy rows (`created_by_id` null) are inserted in SQL, as `tests/support/unassigned-order.ts` does.

- **Access:** `401` without a session; `403` for `FINANCE` and `ADMIN` on both routes; `200` for `SELLER` and `MANAGER`.
- **Scope (RN-08):** every scenario of "Orders are limited to the user who created them", including the identical `404` body for another user's order and a random UUID, manager drafts assigned to a seller, the legacy fallback with and without a seller, creator over assigned seller, the portfolio move, and `400` for `sellerId` or `createdById` in the query.
- **List:** fields of each kind of order, newest first, ties stable on two reads, ERP total shown when present, empty list.
- **Filters:** customer, status, both, a customer without own orders and a random customer UUID (`200`, empty), invalid values (`400`).
- **Pages:** 45 orders in 20/20/5, exactly 20 (no cursor), 25 orders at the same instant across the boundary, a new order between pages, an invalid cursor (`400`), a cursor of another user.
- **Detail:** sent order with two items in product-code order, draft unchanged after reading (compare `updatedAt` and items), malformed ID (`400`).
- **History:** the creation-to-acceptance sequence with two actors and their names, same-instant entries in recording order, empty history, renamed actor.
- **Coexistence:** `GET /api/v1/orders/mine` answers `200`, and the existing draft list and draft read answer exactly as before for a seller-created and a manager-created draft.
- **Contract:** a unit test, `src/modules/orders/order-tracking.openapi.test.ts`, checks the generated document for both paths, their parameters, response codes and component fields; `pnpm openapi:check` verifies `openapi.json`.
- A cursor encode/decode unit test is added only if the Refactor phase extracts the cursor into its own file; the integration tests already cover it through the API.
