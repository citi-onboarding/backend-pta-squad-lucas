# Technical Design: s3-03-app-home-numbers

## Overview

Extend the existing `src/modules/dashboard/` module with `GET /api/v1/dashboard/summary` so the manager mobile app (`F16`) retrieves all home-screen indicators in a single authenticated request while strictly preserving module boundaries and `RN-14` (no ERP calls).

## Architecture & Module Isolation

- **Module Boundary:** All new logic stays inside `src/modules/dashboard/`. Modules never import other modules (`AGENTS.md`). Therefore, `PrismaDashboardRepository` queries `receivables` (unpaid rows) and `churn_risks` (band counts) directly through `this.database`, rather than importing from `overdue-customers` or `churn-risk`.
- **RBAC Split in Router:**
  - `GET /api/v1/dashboard/weekly-revenue` keeps `accessGuard` (`requireRole("MANAGER", "FINANCE")`).
  - `GET /api/v1/dashboard/summary` uses `managerGuard` (`requireRole("MANAGER")`), injected by `src/app/create-app.ts`.
  - This guarantees zero regression on the web revenue dashboard while enforcing `MANAGER`-only access on the mobile summary endpoint.

## Data & Domain Calculations

1. **Revenue (`revenue`):**
   - Reuses `getWeeklyRevenue({})` inside `createDashboardService`.
   - Exposes `weekStart`, `weekEnd`, `totalCents`, `previousWeekCents`, `changePct`, and `bySeller` (already deduplicated per `RN-17`, ordered by descending `revenueCents`, and anchored to `America/Recife` calendar weeks).
2. **Overdue (`overdue`):**
   - `PrismaDashboardRepository.listUnpaidReceivables()` fetches unpaid (`paidAt: null`) receivables selecting only `customerId`, `amountCents`, and `dueDate`.
   - `dashboard.service.ts` compares each receivable's `dueDate` calendar day (`toCalendarDayKey`) against today's `America/Recife` calendar day (`recifeCalendarDay(now())`), matching `ADR-0007` and `overdue-customers.service.ts`.
   - Aggregates distinct `customerId` values into `customerCount` and sums `amountCents` into `totalOverdueCents`.
3. **Churn Risk (`churnRisk`):**
   - `PrismaDashboardRepository.countChurnRiskByBand()` counts `HIGH` and `MEDIUM` rows of `churn_risks` joined to `customers` on the ERP code, the same scope as the churn-risk list, and returns `{ highCount, mediumCount }`. Risks whose code matches no portal customer are left out so the app home and the list agree.
   - Runs concurrently with weekly revenue and unpaid receivable queries via `Promise.all`.

## Contract & Compatibility

- Response is validated at runtime with `dashboardSummaryResponseSchema` before sending (`response.json(dashboardSummaryResponseSchema.parse(result))`).
- Registered in `src/modules/dashboard/dashboard.openapi.ts` as `DashboardSummaryResponse` and `/api/v1/dashboard/summary`, with `openapi.json` regenerated via `pnpm openapi:generate`.
- No database migrations are required; fully backward-compatible with all existing endpoints.

## Decisions & Trade-offs

- **Dedicated `/summary` endpoint vs. multiple mobile calls:** Chosen dedicated `/summary` endpoint as specified in `S3-03` so the mobile app makes one round-trip and caches one coherent snapshot via `fetchWithCache`. Rejected calling three separate endpoints on mobile because it triples latency, complicates offline cache coherence, and would expose partial-failure states on the home screen.
- **Direct Prisma queries in `PrismaDashboardRepository` vs. cross-module service import:** Chosen direct repository queries to uphold the repository's strict module-isolation invariant (`AGENTS.md`). The overdue date-comparison helper is 10 lines and easy to keep aligned with `ADR-0007`.
- **No ADR needed:** This is an additive read-only endpoint inside an existing module with no schema changes or cross-cutting architectural impact.
