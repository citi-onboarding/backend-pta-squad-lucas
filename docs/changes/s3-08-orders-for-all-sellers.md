---
change_id: s3-08-orders-for-all-sellers
date: 2026-12-09
status: in-progress
owners: [Gabriel Stamford]
tags: [orders, rbac, rn-08, tracking]
related_adrs: [ADR-0004, ADR-0008, ADR-0009, ADR-0010]
openspec_change: openspec/changes/s3-08-orders-for-all-sellers/
---

# Orders tracking across all sellers for manager and finance (`S3-08`)

## Objective

Extend `GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id` so `MANAGER` and `FINANCE` can view and filter orders from all sellers while `SELLER` sees all orders assigned to their portfolio (`Order.sellerId = actor.id`), including orders created by a manager for their customers, while keeping `FINANCE` strictly read-only (`F10`, `RN-08`).

## Change made

- Replaced the `createdById`-based `ownedBy` filter in `src/modules/orders/order-tracking.repository.ts` with `visibleTo`:
  - `SELLER`: `{ sellerId: id, customer: { sellerId: id } }` (portfolio-assigned orders, including manager-created drafts, while revoking access if the customer moves portfolio).
  - `MANAGER` and `FINANCE`: `{}` (all sellers' orders, including unassigned orders).
- Added optional `sellerId` (UUID) query parameter in `order-tracking.schemas.ts`, `order-tracking.service.ts`, and `order-tracking.repository.ts` combined via `AND` with `visibleTo(actor)` so a `SELLER` can never read outside their portfolio.
- Added `seller: { id, name } | null` (`trackedSellerSchema`) to `trackedOrderSummarySchema` and `trackedOrderSchema`, updated `order-tracking.openapi.ts`, and regenerated `openapi.json`.
- Split route guards in `src/modules/orders/orders.router.ts` and `src/app/create-app.ts`: `GET /mine` and `GET /mine/:id` use `trackingGuard: requireRole("SELLER", "MANAGER", "FINANCE")` before `router.use(accessGuard)` (`SELLER`, `MANAGER`), keeping all draft/edit/send routes `403` for `FINANCE`.

## Resulting behavior

- `SELLER` sees every order assigned to their portfolio (including drafts created by a `MANAGER` for their customers) and receives `404` for any order outside their portfolio.
- `MANAGER` and `FINANCE` see orders across all sellers, receive `seller: { id, name } | null` on every order, and can filter by `sellerId`, `customerId`, and `status`.
- `FINANCE` receives `403` on all draft creation, editing, credit-check, and ERP-send routes.
- `ADMIN` receives `403` and unauthenticated clients receive `401`.

## Impact

- **API:** Additive query param `sellerId` and response field `seller` on `GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id`; `openapi.json` updated.
- **Database:** No migrations required (`orders.seller_id` already exists).
- **Security:** Role scope (`RN-08`) and finance read-only access enforced server-side.

## Validations executed

- `vitest run src/modules/orders/order-tracking.service.test.ts src/modules/orders/order-tracking.openapi.test.ts`: 9/9 passed.
- `vitest run --config vitest.integration.config.ts src/app/create-app-order-tracking.integration.test.ts` (PostgreSQL Testcontainers): 50/50 passed.
- `vitest run tests/architecture`: 3/3 passed.
- `tsc --noEmit` & `tsc -p tsconfig.build.json`: passed.
- `eslint` & `prettier` on touched files: 0 errors, 0 warnings.
- `node --import tsx scripts/check-openapi.ts`: passed.
- `openspec validate --all --strict --no-interactive`: 33/33 valid.
- `node scripts/check-agent-skills.mjs`: passed.

## Related artifacts

- Proposal: [proposal.md](../../openspec/changes/s3-08-orders-for-all-sellers/proposal.md)
- Specification: [spec.md](../../openspec/changes/s3-08-orders-for-all-sellers/specs/orders-tracking/spec.md)
- Design: [design.md](../../openspec/changes/s3-08-orders-for-all-sellers/design.md)
- Tasks: [tasks.md](../../openspec/changes/s3-08-orders-for-all-sellers/tasks.md)

## Usage

```http
GET /api/v1/orders/mine?sellerId=<seller-uuid>&status=DRAFT HTTP/1.1
Authorization: Bearer <manager-or-finance-token>
```

## Implementation notes

No ADR was required because this is a scoped behavioral refinement inside `src/modules/orders/` with no schema or cross-cutting architectural change.
