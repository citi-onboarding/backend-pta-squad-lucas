# Change Proposal: s3-03-app-home-numbers

## Why

Managers using the DistriLux mobile application (`F16`) need an at-a-glance home screen summarizing the week's commercial performance and operational alerts: weekly revenue compared with the previous week (including seller breakdown), overdue customers and overdue total amount, and active churn-risk counts by band (`HIGH` and `MEDIUM`). Today, the backend exposes `/api/v1/dashboard/weekly-revenue` for `MANAGER` and `FINANCE`, but there is no single consolidated endpoint restricted to `MANAGER` that supplies all home-screen numbers in one request for mobile consumption.

## What Changes

- Add `GET /api/v1/dashboard/summary` to the `dashboard` module, restricted strictly to the `MANAGER` role (`requireRole("MANAGER")`), returning:
  - `revenue`: current week bounds (`weekStart`, `weekEnd`), `totalCents`, `previousWeekCents`, `changePct` (`null` when `previousWeekCents === 0`), and `bySeller` breakdown computed using the existing `RN-17` weekly revenue logic.
  - `overdue`: `customerCount` (distinct customers with at least one overdue unpaid receivable) and `totalOverdueCents` (sum of `amountCents` of overdue unpaid receivables), using the `America/Recife` calendar day (`ADR-0007`).
  - `churnRisk`: `highCount` and `mediumCount` counted from persisted `churn_risks` records.
- Register runtime Zod schemas (`dashboardSummaryResponseSchema`) and OpenAPI 3.1 contract metadata for `GET /api/v1/dashboard/summary`, and regenerate `openapi.json`.
- Update `createDashboardRouter` to accept both `accessGuard` (`MANAGER`, `FINANCE` for `/weekly-revenue`) and `managerGuard` (`MANAGER` only for `/summary`).

## Scope

### In Scope

- Backend read-only endpoint `GET /api/v1/dashboard/summary` inside `src/modules/dashboard/`.
- Reuse of existing `dashboard.service.ts` weekly revenue computation (`RN-17`).
- Direct repository queries against `receivables` and `churn_risks` within `PrismaDashboardRepository` (preserving module isolation).
- Zod response validation, OpenAPI 3.1 registration, unit tests, router/app authorization tests, and PostgreSQL Testcontainers integration tests.

### Out of Scope

- Any ERP HTTP call (`RN-14`: mobile and summary reads only query persisted portal data).
- Database migrations or schema changes (`receivables`, `historical_receivables`, `customers`, and `churn_risks` already exist on `develop`).
- Full churn-risk customer list (`S3-01` / `S3-06`) or notifications/alerts screens.
- Historical week query parameter on `/summary` (always summarizes the current week in `America/Recife`).

## Impact

- **Business:** Gives commercial managers a single, fast mobile summary of weekly revenue, overdue exposure, and churn risk without opening multiple web pages.
- **Security:** Enforces strict `MANAGER`-only RBAC (`401` unauthenticated, `403` for `FINANCE`, `SELLER`, and `ADMIN`), aligned with `RN-14` and mobile app scope.
- **API:** Additive read-only endpoint `GET /api/v1/dashboard/summary` with strict Zod validation and updated `openapi.json`; existing `GET /api/v1/dashboard/weekly-revenue` remains unchanged.
- **Database Migration:** None.
- **Observability:** Uses existing Express request-id, Pino structured HTTP logging, and RFC 9457 error handling.
- **Documentation:** Updates `openapi.json`, `docs/changes/s3-03-app-home-numbers.md`, and `docs/changes/README.md`.
