# Change Proposal: s3-08-orders-for-all-sellers

## Why

Today, `GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id` restrict results to orders where `createdById` matches the requesting user and forbid the `FINANCE` role. This causes three operational problems (`F10`, `RN-08`):

1. Commercial managers (`MANAGER`) cannot monitor orders created by their sales team.
2. Finance users (`FINANCE`) see an empty/placeholder "Pedidos" screen instead of company-wide order visibility.
3. Salespeople (`SELLER`) cannot see orders that a manager drafted for customers in their own portfolio (`Order.sellerId = seller.id`).

## What Changes

- Replace the `createdById`-based `ownedBy` filter in `PrismaOrderTrackingRepository` with role-based scope (`RN-08`):
  - `SELLER`: sees all orders assigned to their portfolio (`Order.sellerId = actor.id`), including drafts created by a manager for their customers, and receives `404` when opening any order outside their portfolio.
  - `MANAGER` and `FINANCE`: see orders across all sellers.
- Split order-tracking read authorization from order-mutation authorization in `createOrdersRouter` and `createApp`:
  - `GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id` accept `SELLER`, `MANAGER`, and `FINANCE`.
  - All draft creation, editing, credit-check, and ERP-send routes remain restricted to `SELLER` and `MANAGER` (`FINANCE` receives `403`).
- Add optional `sellerId` (UUID) query filter to `GET /api/v1/orders/mine`, combined with the actor's scope via `AND` so a `SELLER` can never expand scope beyond their own portfolio.
- Include `seller: { id, name } | null` on `TrackedOrderSummary` and `TrackedOrder`, update `order-tracking.openapi.ts`, and regenerate `openapi.json`.

## Scope

### In Scope

- Role-based read scope in `src/modules/orders/order-tracking.repository.ts` and `order-tracking.service.ts`.
- `sellerId` query filter and `seller` response field in `order-tracking.schemas.ts` and `order-tracking.openapi.ts`.
- Separate `trackingGuard` (`SELLER`, `MANAGER`, `FINANCE`) vs. `accessGuard` (`SELLER`, `MANAGER`) in `orders.router.ts` and `src/app/create-app.ts`.
- Unit, router, OpenAPI, app RBAC, and PostgreSQL Testcontainers integration tests.

### Out of Scope

- Database migrations (`orders.seller_id` and its relation to `users` already exist).
- Finance approval/rejection queue (`AWAITING_FINANCE` workflow).
- Changing write/draft/send permissions (finance stays strictly read-only).

## Impact

- **Business:** Gives managers and finance full visibility over all commercial orders and ensures sellers see manager-created orders for their portfolio customers.
- **Security:** Enforces `RN-08` server-side across all four roles (`SELLER` scoped to `Order.sellerId`, `MANAGER`/`FINANCE` read-all, `FINANCE` forbidden `403` on all write endpoints, `ADMIN` forbidden `403` everywhere, unauthenticated `401`).
- **API:** Additive query param `sellerId` and response field `seller` on `GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id`, with `openapi.json` regenerated.
- **Database Migration:** None.
- **Observability:** Uses existing structured HTTP logging and RFC 9457 Problem Details.
- **Documentation:** Updates `openapi.json`, `docs/changes/s3-08-orders-for-all-sellers.md`, and `docs/changes/README.md`.
