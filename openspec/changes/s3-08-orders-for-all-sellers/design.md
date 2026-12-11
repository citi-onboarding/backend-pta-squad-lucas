# Technical Design: s3-08-orders-for-all-sellers

## Overview

Update the order-tracking slice of `src/modules/orders/` so `MANAGER` and `FINANCE` can view and filter orders across all sellers while `SELLER` sees all orders assigned to their portfolio (`Order.sellerId = actor.id`), strictly enforcing `RN-08` and read-only access for `FINANCE` on the server.

## Architecture & Module Isolation

- All changes remain inside `src/modules/orders/` and `src/app/create-app.ts` (zero cross-module imports).
- **Guard split in `createOrdersRouter`:**
  - Introduce `trackingGuard?: RequestHandler` on `OrdersRouterOptions` (defaulting to `accessGuard` for backward compatibility in isolated router tests).
  - Mount `GET /mine` and `GET /mine/:id` with `trackingGuard` BEFORE `router.use(accessGuard)`.
  - In `src/app/create-app.ts`, pass `trackingGuard: requireRole("SELLER", "MANAGER", "FINANCE")` while keeping `accessGuard: requireRole("SELLER", "MANAGER")` for all draft and send endpoints.
- **Repository scope (`order-tracking.repository.ts`):**
  - Replace `ownedBy({ id, role })` with `visibleTo({ id, role })`:
    - `SELLER`: `{ sellerId: id }`
    - `MANAGER` / `FINANCE`: `{}` (all orders)
  - In `listConditions(actor, { customerId, sellerId, status, after })`, always push `visibleTo(actor)` into the `AND` array alongside optional `{ sellerId }`, `{ customerId }`, `{ status }`, and cursor predicates. Combining `visibleTo(actor)` and `{ sellerId }` with `AND` guarantees that a `SELLER` querying another `sellerId` receives zero rows.
  - Extend `summarySelect` (and therefore `detailSelect`) with `seller: { select: { id: true, name: true } }`.
- **Schemas & OpenAPI:**
  - Add `sellerId: z.uuid().optional()` to `orderTrackingQuerySchema`.
  - Add `trackedSellerSchema = z.strictObject({ id: z.uuid(), name: z.string() })` and `seller: trackedSellerSchema.nullable()` to `trackedOrderSummarySchema` (inherited by `trackedOrderSchema`).
  - Update `order-tracking.openapi.ts` (`403` description and route summaries) and regenerate `openapi.json`.

## Decisions & Trade-offs

- **Scope by `Order.sellerId` for sellers:** Directly satisfies `S3-08` ("vendedor vê os pedidos da carteira (`Order.sellerId = ele`), inclusive os montados pela gerente"). Manager-created drafts already assign `Order.sellerId = customer.sellerId` (`assign-manager-drafts-to-portfolio-seller`), so sellers immediately see them without extra joins.
- **No database migration:** `orders.seller_id` and its foreign key to `users.id` already exist in `prisma/schema.prisma`.
- **No ADR needed:** Scoped behavioral update inside the existing `orders` module with no schema or cross-cutting architectural change.
