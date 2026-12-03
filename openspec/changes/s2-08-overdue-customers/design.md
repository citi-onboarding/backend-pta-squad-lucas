## Context

See `proposal.md` for motivation and scope. `s1-01-data-model` and `s1-03-erp-sync` populate `customers` (`erp_id`, `name`, `erp_seller_name`, optional `seller_id`) and `receivables` (`erp_id`, `customer_id`, `installment`, `amount_cents`, `due_date`, `paid_at`, `status`). `s1-04-auth-roles` provides `createRoleGuard` in `src/app/create-app.ts`. Modules under `src/modules/` are isolated from one another and depend only on `src/shared/`.

## Goals / Non-Goals

**Goals:**

- Create an isolated `src/modules/overdue-customers/` module following `src/app -> src/modules -> src/shared`.
- Compute calendar-day lateness deterministically against `America/Recife` using an injected `now: () => Date` clock so tests are repeatable across timezones.
- Use the portfolio link that `link-customer-seller-portfolio` (ADR-0008) maintains in `Customer.sellerId` as the only source of seller ownership, and still show customers whose ERP seller has no portal account under that ERP name.
- Keep Zod runtime validation, response serialization, and `openapi.json` synchronized.

**Non-Goals:**

- Modifying database tables, migrations, or ERP synchronization behavior.
- Introducing cross-module imports (for example importing `contracts` date helpers directly).

## Decisions

### D1: Return `{ sellers, items }` with embedded overdue `receivables` per customer

- **Choice:** `GET /api/v1/overdue-customers` returns `{ sellers: [{ id, name }], items: [{ customer: { id, code, name }, seller: { id, name } | null, overdueCents, maxDaysLate, receivables: [{ erpId, installment, dueDate, daysLate, amountCents }] }] }`.
- **Rationale:** `GET /api/v1/users` is restricted to `ADMIN`, so `MANAGER` and `FINANCE` cannot call it to populate the portfolio filter dropdown. Returning `sellers` (distinct portfolios with overdue titles) alongside `items` and embedding each customer's overdue `receivables` powers the summary cards, portfolio filter, ranked table, and inline expandable title breakdown in a single round-trip without N+1 requests.
- **Alternatives rejected:** Separate `/api/v1/overdue-customers/:id/receivables` endpoint (adds unnecessary latency for 1–5 overdue titles per customer); calling `/api/v1/users` from the frontend (forbidden for `MANAGER`/`FINANCE`).

### D2: Seller portfolio comes from `Customer.sellerId` only

- **Choice:** A customer belongs to the seller of `customer.seller` (the `seller_id` link). A customer without a link but with a non-blank `erpSellerName` is grouped under `{ id: erpSellerName, name: erpSellerName }`, using the stored text as is and looking up no user. A customer with neither has no seller. `?sellerId=` matches the resolved `seller.id`.
- **Rationale:** `link-customer-seller-portfolio` (ADR-0008) fills and repairs `seller_id` on every sync and seller registration with the official rule: exact ERP seller name and role `SELLER`. A second lookup here (trimmed names, any role) would attribute customers that the official rule deliberately leaves unlinked, so the dashboard and the seller's own screens would show different portfolios. Seller nicknames of the historical spreadsheets are normalized by `s1-07-history-load` and never reach `customers`.
- **Alternatives rejected:** Matching `erpSellerName` against users here, even trimmed (a second portfolio rule; any tolerance belongs in ADR-0008); hiding unlinked customers from the seller list (their ERP seller would disappear from the dashboard until an account exists).

### D3: Timezone-safe calendar day comparison in `America/Recife`

- **Choice:** Convert `now()` to its `America/Recife` calendar day and compare against each receivable's stored UTC calendar day (`dueDate`), keeping `paidAt === null` and `dueDate < today` as the canonical overdue predicate.
- **Rationale:** Matches the convention established in `contracts` (`F21`), preventing UTC midnight offsets from shifting due dates by one day on servers running in UTC or `-03:00`.
- **Alternatives rejected:** Relying on static `status === 'OVERDUE'` alone (could become stale between sync ticks at midnight) or raw `new Date()` timestamp subtraction (sensitive to time-of-day).

### D4: No new ADR required

- **Choice:** Record design choices locally in this change without creating a new ADR.
- **Rationale:** This module introduces no new dependency, infrastructure boundary, database migration, or cross-cutting invariant beyond `ADR-0001` (integer cents) and existing authentication/OpenAPI conventions.

## Risks / Trade-offs

- **[Unfiltered `sellers` list computation when `sellerId` is passed]** → Mitigation: Fetch all currently overdue receivables (typically < 50 rows across 120 customers), derive the full `sellers` list once, and apply the `sellerId` filter in memory before sorting.
