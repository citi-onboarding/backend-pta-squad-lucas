## Context

See `proposal.md` for business motivation and `specs/weekly-revenue/spec.md` for behavioral requirements.

Two tables hold receivable history in PostgreSQL (`prisma/schema.prisma`):

- `receivables` (synchronized from the ERP via `s1-03-erp-sync`), keyed by integer `erpId` and linked via `customerId` to `customers`. Per `ADR-0002`, ERP receivable coverage begins on `2026-10-01`.
- `historical_receivables` (cleaned and loaded from legacy spreadsheets via `s1-07-history-load`), keyed by integer `titleId` and carrying `customerCode` (matching `customers.erpId`) plus `HistoricalReceivableStatus` (`PAID`, `OPEN`, `OVERDUE`, `REVERSED`). Because the historical spreadsheet export overlapped October 2026, titles can appear in both tables.

Per `AGENTS.md`, dependencies flow strictly from `src/app` → `src/modules` → `src/shared`, modules never import other modules, external dependencies are injected behind interfaces, and every HTTP input/output is validated with Zod and reflected in `openapi.json`.

## Goals / Non-Goals

**Goals:**

- Isolate `RN-17` source unification and deduplication inside `src/modules/dashboard/issued-receivables.ts` behind an injected repository interface so unit tests verify September, October, and cross-`2026-10-01` windows in milliseconds without database coupling.
- Isolate Monday–Sunday week calculation in a single pure helper so any future DistriLux week-definition change touches one function.
- Support the under-3-second dashboard loading target with the complete history; endpoint and integrated-page measurements are still pending. Existing date-range queries have no declared `issued_at` index on either receivable table.

**Non-Goals:**

- Promoting date helpers across modules into `src/shared` (per `ADR-0007`, module-local calendar helpers preserve strict module isolation unless a cross-cutting change warrants promotion).
- Caching weekly totals in Redis or memory. Reading persisted data directly reflects completed ERP sync runs; query latency with the complete history must be measured before deciding whether optimization is necessary.

## Decisions

### 1. Source Cutoff and Global ERP Title Precedence (`issued-receivables.ts`)

- **Decision:** Define `ERP_CUTOFF_DAY = 2026-10-01`. For an inclusive calendar range `[from, to]`:
  1. When `to >= 2026-10-01`, query `receivables` with `issuedAt` in `[max(from, 2026-10-01T00:00:00.000Z), toT23:59:59.999Z]` including `customer` (`erpId`, `state`, `erpSellerName`, `seller { id, name }`).
  2. When `from < 2026-10-01`, query `historical_receivables` with `status != 'REVERSED'` and `issuedAt` in `[fromT00:00:00.000Z, min(to, 2026-09-30)T23:59:59.999Z]`. Look up any matching `erpId` in `receivables` for those candidate `titleId`s (`WHERE erp_id IN (...)`) and discard any historical row whose `titleId` exists in `receivables` (whether inside `[from, to]` or on another ERP issue date). The production tables enforce unique title IDs; historical candidates are filtered against existing ERP title IDs before combining the source slices.
  3. Join remaining historical rows to `customers` via `customerCode === customer.erpId`. If a historical row references an unknown `customerCode`, fall back safely to `seller: null` and `state: "Não informado"` rather than failing the request.
- **Alternatives considered:**
  - _Deduplicate only within the `[from, to]` slice:_ Rejected because if a title had `issuedAt = 2026-09-30` in the spreadsheet and `issuedAt = 2026-10-05` in the ERP, checking only within a single week would count it in Week 1 (from spreadsheet) and again in Week 2 (from ERP), violating `RN-17` ("the same title never counts twice"). Checking candidate `titleId`s against `receivables.erp_id` (unique B-tree index) uses the existing unique ERP-title index to prevent cross-source duplication.
  - _SQL `UNION ALL` raw query:_ Rejected because Prisma typed queries + pure TypeScript unification in `issued-receivables.ts` keep business rules unit-testable without a database and avoid raw SQL maintenance.

### 2. Single Monday–Sunday Week Helper & `America/Recife` Clock (`ADR-0007`)

- **Decision:** Keep a single pure function `getWeekBounds(referenceDay: Date): { weekStart: Date; weekEnd: Date }` using Monday (`weekStartsOn: 1`) through Sunday. Default reference day when `weekStart` is omitted comes from injected `now: () => Date` converted to `America/Recife` calendar day (`ADR-0007`). When `weekStart` (`YYYY-MM-DD`) is provided, parse its calendar day and pass it through `getWeekBounds` so the service always compares aligned Monday–Sunday weeks (`current` vs `subWeeks(..., 1)`).
- **Alternatives considered:**
  - _Reject non-Monday `weekStart` dates with `400`:_ Rejected because normalizing any valid calendar date through `getWeekBounds` lets a native `<input type="date">` or URL query pick any day in a week and automatically land on its Monday–Sunday window, while keeping the Monday rule in a single function if DistriLux changes the week start day later.

### 3. Seller Portfolio Resolution (`ADR-0008`)

- **Decision:** Follow `ADR-0008` identically to `overdue-customers`: use `customer.seller` (`{ id, name }`) when `seller_id` is linked; otherwise use non-blank `customer.erpSellerName` (`{ id: erpSellerName, name: erpSellerName }`) without matching `users` by name; otherwise group under `{ sellerId: null, sellerName: "Sem carteira" }`.

### 4. ADR Evaluation

- **Decision:** No new ADR is required. All cross-cutting rules used here — integer cents (`ADR-0001`), `2026-10-01` ERP receivable boundary (`ADR-0002`), `REVERSED` historical receivable semantics (`ADR-0001` / `ADR-0006`), `America/Recife` reference day + UTC calendar storage (`ADR-0007`), and `seller_id` portfolio resolution (`ADR-0008`) — are already established ADRs.

## Risks / Trade-offs

- **[Risk] Full-history performance is unverified and neither receivable table has a declared `issued_at` index** → **Mitigation:** Measure the endpoint and integrated dashboard with the complete history against the 3-second page-loading target. Evaluate any optimization through the specification and TDD flow only if measurements justify it.

- **[Risk] Historical `issuedAt` timestamps with non-midnight UTC times** → **Mitigation:** Query inclusive UTC day bounds (`00:00:00.000Z` through `23:59:59.999Z`) and extract UTC calendar days (`getUTCFullYear`, `getUTCMonth`, `getUTCDate`) per `ADR-0007`.
- **[Risk] `previousWeekCents === 0` division by zero** → **Mitigation:** Explicitly return `changePct: null` in both service logic and Zod/OpenAPI schema (`z.number().nullable()`).
