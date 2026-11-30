## Context

See `proposal.md` for motivation and scope. `s1-01-data-model` and `s1-03-erp-sync` populate `customers` (`erp_id`, `name`, `erp_seller_name`, optional `seller_id`) and `receivables` (`erp_id`, `customer_id`, `installment`, `amount_cents`, `due_date`, `paid_at`, `status`). `s1-04-auth-roles` provides `createRoleGuard` in `src/app/create-app.ts`. Modules under `src/modules/` are isolated from one another and depend only on `src/shared/`.

## Goals / Non-Goals

**Goals:**

- Create an isolated `src/modules/overdue-customers/` module following `src/app -> src/modules -> src/shared`.
- Compute calendar-day lateness deterministically against `America/Recife` using an injected `now: () => Date` clock so tests are repeatable across timezones.
- Support seller portfolio display and filtering seamlessly whether `Customer.sellerId` is linked to a `User` row or only `Customer.erpSellerName` is populated by ERP sync.
- Keep Zod runtime validation, response serialization, and `openapi.json` synchronized.

**Non-Goals:**

- Modifying database tables, migrations, or ERP synchronization behavior.
- Introducing cross-module imports (for example importing `contracts` date helpers directly).

## Decisions

### D1: Return `{ sellers, items }` with embedded overdue `receivables` per customer

- **Choice:** `GET /api/v1/overdue-customers` returns `{ sellers: [{ id, name }], items: [{ customer: { id, code, name }, seller: { id, name } | null, overdueCents, maxDaysLate, receivables: [{ erpId, installment, dueDate, daysLate, amountCents }] }] }`.
- **Rationale:** `GET /api/v1/users` is restricted to `ADMIN`, so `MANAGER` and `FINANCE` cannot call it to populate the portfolio filter dropdown. Returning `sellers` (distinct portfolios with overdue titles) alongside `items` and embedding each customer's overdue `receivables` powers the summary cards, portfolio filter, ranked table, and inline expandable title breakdown in a single round-trip without N+1 requests.
- **Alternatives rejected:** Separate `/api/v1/overdue-customers/:id/receivables` endpoint (adds unnecessary latency for 1–5 overdue titles per customer); calling `/api/v1/users` from the frontend (forbidden for `MANAGER`/`FINANCE`).

### D2: Seller identity resolution across `Customer.seller` and `Customer.erpSellerName`

- **Choice:** Resolve a customer's seller using their linked `User` (`customer.seller`) first; when `sellerId` is `null`, match `customer.erpSellerName` against `SELLER` users' `erpSellerName`, falling back to `{ id: erpSellerName, name: erpSellerName }` when no `User` record matches. Filter `?sellerId=` against the resolved `seller.id` (as well as raw `customer.sellerId` and `customer.erpSellerName`).
- **Rationale:** `s1-03-erp-sync` populates `customer.erpSellerName` while leaving `customer.sellerId` `null` unless explicitly linked. Resolving across both guarantees filtering works both in unit/integration fixtures using `sellerId` UUIDs and against real ERP-synced data.
- **Alternatives rejected:** Filtering strictly on `customer.sellerId` (would return empty portfolios on freshly synced ERP data).

### D3: Timezone-safe calendar day comparison in `America/Recife`

- **Choice:** Convert `now()` to its `America/Recife` calendar day and compare against each receivable's stored UTC calendar day (`dueDate`), keeping `paidAt === null` and `dueDate < today` as the canonical overdue predicate.
- **Rationale:** Matches the convention established in `contracts` (`F21`), preventing UTC midnight offsets from shifting due dates by one day on servers running in UTC or `-03:00`.
- **Alternatives rejected:** Relying on static `status === 'OVERDUE'` alone (could become stale between sync ticks at midnight) or raw `new Date()` timestamp subtraction (sensitive to time-of-day).

### D4: No new ADR required

- **Choice:** Record design choices locally in this change without creating a new ADR.
- **Rationale:** This module introduces no new dependency, infrastructure boundary, database migration, or cross-cutting invariant beyond `ADR-0001` (integer cents) and existing authentication/OpenAPI conventions.

## Risks / Trade-offs

- **[Unfiltered `sellers` list computation when `sellerId` is passed]** → Mitigation: Fetch all currently overdue receivables (typically < 50 rows across 120 customers), derive the full `sellers` list once, and apply the `sellerId` filter in memory before sorting.
