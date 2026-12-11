# Tasks: s3-08-orders-for-all-sellers

## Phase 1: SDD

- [x] 1.1 Create OpenSpec change `s3-08-orders-for-all-sellers` with `proposal.md`, `specs/orders-tracking/spec.md`, `design.md`, and `tasks.md`.
- [x] 1.2 Validate the OpenSpec change with `openspec validate s3-08-orders-for-all-sellers --strict`.

## Phase 2: Red (Failing Tests)

- [x] 2.1 Write failing PostgreSQL integration tests in `src/app/create-app-order-tracking.integration.test.ts` verifying `SELLER` sees `Order.sellerId = seller.id` (including manager-created orders), cannot open another seller's order (`404`), `MANAGER` and `FINANCE` see all sellers' orders, and `sellerId` filtering works without leaking across portfolios.
- [x] 2.2 Write failing unit, RBAC, and OpenAPI tests in `src/modules/orders/order-tracking.service.test.ts` and `order-tracking.openapi.test.ts` verifying `FINANCE` gets `200` on `GET /api/v1/orders/mine` and `/mine/:id`, `403` on draft/send routes, `ADMIN` gets `403`, unauthenticated gets `401`, and `sellerId`/`seller` appear in OpenAPI.
- [x] 2.3 Run Vitest to confirm the new tests fail for the expected missing-implementation reasons.

## Phase 3: Green (Minimal Implementation)

- [x] 3.1 Update `order-tracking.schemas.ts` and `order-tracking.openapi.ts` with `sellerId` query filter and `seller` response field.
- [x] 3.2 Update `order-tracking.repository.ts` and `order-tracking.service.ts` to apply role-based scope (`RN-08`), `sellerId` filter, and select `seller { id, name }`.
- [x] 3.3 Wire `trackingGuard` (`SELLER`, `MANAGER`, `FINANCE`) in `orders.router.ts` and `src/app/create-app.ts` while keeping write routes `SELLER | MANAGER` only.
- [x] 3.4 Regenerate `openapi.json` and run unit, OpenAPI, router, app, and PostgreSQL integration tests until all pass.

## Phase 4: Refactor

- [x] 4.1 Review naming, types, formatting, and test clarity while keeping all checks green.

## Phase 5: Consolidation & Verification

- [x] 5.1 Run verification: `typecheck`, `lint`, `prettier`, `test`, `test:integration`, `test:architecture`, `build`, `openapi:check`, `skills:check`, and `openspec validate --all --strict`.
- [x] 5.2 Create `docs/changes/s3-08-orders-for-all-sellers.md` and update `docs/changes/README.md`.
