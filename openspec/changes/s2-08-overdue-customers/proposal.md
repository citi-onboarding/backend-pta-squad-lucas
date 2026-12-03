## Why

Finance and commercial leadership at DistriLux currently sum overdue customer receivables manually to decide whom to call first. Now that ERP customers and receivables are synchronized into PostgreSQL (`s1-03-erp-sync`), the backend must expose an authenticated endpoint that aggregates unpaid past-due receivables per customer, ordered from the longest delay to the shortest, with optional seller portfolio filtering and per-title breakdown.

## What Changes

- Add a new `overdue-customers` backend module exposing `GET /api/v1/overdue-customers` with an optional `sellerId` query filter, restricted to `MANAGER` and `FINANCE` roles.
- Aggregate unpaid receivables whose due date is strictly before the current calendar day in `America/Recife` by customer, computing total `overdueCents` (integer cents, `RN-13`), `maxDaysLate`, and the ordered list of overdue receivables (`erpId`, `installment`, `dueDate`, `daysLate`, `amountCents`).
- Resolve each customer's seller portfolio from the `seller_id` link maintained by `link-customer-seller-portfolio` (ADR-0008); a customer without a link is grouped under its synchronized `erpSellerName` without looking up any user, returning both the filtered `items` list (ordered by `maxDaysLate` descending) and the distinct `sellers` list for portfolio selection.
- Register request/response Zod schemas and OpenAPI 3.1 documentation (`openapi.json`).

### In Scope

- `GET /api/v1/overdue-customers` endpoint, optional `sellerId` query validation, `MANAGER`/`FINANCE` role authorization, overdue aggregation, per-customer receivable detail list, deterministic ordering, and OpenAPI 3.1 contract update.
- Unit, router, OpenAPI, and PostgreSQL integration tests.

### Out of Scope (Non-Goals)

- Mutating receivables, recording payments, or calling the external ERP API.
- Including historical pre-October 2026 spreadsheet receivables (`historical_receivables`), per task scope (`F14` operates on synchronized ERP receivables).
- Frontend rendering (tracked in the companion change `s2-08-overdue-customers` in `web-pta-squad-lucas`).

## Capabilities

### New Capabilities

- `overdue-customers`: Authenticated listing of customers with unpaid past-due receivables, ordered from largest delay to smallest, with seller portfolio filtering and individual overdue receivable details.

### Modified Capabilities

<!-- None -->

## Impact

- **Business:** Gives Finance (`Sérgio`) and Commercial Management (`Fernanda`) an immediate, prioritized call list ranked by longest overdue delay, total overdue balance, and individual past-due titles per customer.
- **API:** Adds `GET /api/v1/overdue-customers` (optional query parameter `sellerId`) and updates `openapi.json` additively; no existing endpoints change.
- **Database / Migrations:** None — reads existing `receivables`, `customers`, and `users` tables created in Sprint 1 without schema changes.
- **Security:** Enforces session authentication (`401`) and role authorization allowing only `MANAGER` and `FINANCE` (`403` for `SELLER` and `ADMIN`); validates query inputs and serializes responses through Zod schemas.
- **Observability:** Uses existing structured request logging (`pino-http`) without logging customer or financial payloads.
- **Documentation:** Adds OpenSpec artifacts under `openspec/changes/s2-08-overdue-customers/` and (at closure) `docs/changes/s2-08-overdue-customers.md`.
