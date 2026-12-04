## Why

Commercial leadership (`Fernanda`) currently spends Monday mornings manually combining legacy spreadsheet receivables and ERP receivables to report weekly revenue by seller and by state. Because both historical receivables (`s1-07-history-load`) and synchronized ERP receivables (`s1-03-erp-sync`) are already stored in PostgreSQL, the backend can now compute and serve unified weekly revenue directly to the portal (`F13`) and unlock mobile weekly metrics in Sprint 3 (`F16`).

## What Changes

- Add a new `dashboard` backend module (`src/modules/dashboard/`) exposing `GET /api/v1/dashboard/weekly-revenue` with an optional `weekStart` (`YYYY-MM-DD`) query parameter, restricted to `MANAGER` and `FINANCE` sessions.
- Unify issued receivables for any date window (`RN-17`): read synchronized ERP `receivables` from `2026-10-01` onward and non-reversed `historical_receivables` before `2026-10-01`, deduplicating by title number (`erpId` vs `titleId`) with ERP precedence so the same receivable is never counted twice even across weeks crossing `2026-10-01`.
- Compute Monday-through-Sunday week boundaries in a single isolated helper, defaulting to the current calendar day in `America/Recife` (`ADR-0007`), and compare the selected week's integer-cent total (`RN-13`) against the immediately preceding week (`totalCents`, `previousWeekCents`, `changePct`, returning `null` when `previousWeekCents === 0`).
- Join receivables to `customers` (`customerId` for ERP, `customerCode` → `customers.erpId` for historical) to aggregate weekly revenue and percentage share by seller portfolio (`ADR-0008`) and by state (`UF`).
- Register Zod request/response schemas and update the generated OpenAPI 3.1 contract (`openapi.json`).

### In Scope

- `GET /api/v1/dashboard/weekly-revenue?weekStart=` endpoint, Zod query/response schemas, `MANAGER` and `FINANCE` role guard, unified `RN-17` receivable reader (`issued-receivables.ts`), weekly comparison and seller/state aggregations (`dashboard.service.ts`), and OpenAPI 3.1 contract generation.
- Unit tests (including a week crossing `2026-10-01` and title deduplication), router/OpenAPI tests, and PostgreSQL integration tests.

### Out of Scope (Non-Goals)

- Database schema changes or migrations (reads existing `receivables`, `historical_receivables`, `customers`, and `users` tables).
- Monthly revenue evolution, churn-risk summary cards (`F27`), contract notice summary cards, or finance approval queue counts.
- Mutating receivables or triggering ERP synchronization from the dashboard endpoint.
- Web UI implementation (tracked in the companion `s2-07-revenue-dashboard` change in `web-pta-squad-lucas`).

## Capabilities

### New Capabilities

- `weekly-revenue`: Authenticated weekly commercial revenue summary uniting historical and ERP issued receivables without duplication, with week-over-week comparison and breakdowns by seller portfolio and customer state.

### Modified Capabilities

<!-- None -->

## Impact

- **Business:** Eliminates manual Monday spreadsheet consolidation by serving accurate, deduplicated weekly revenue totals, week-over-week variation, seller rankings, and state shares (`RN-17`, `RN-13`).
- **API:** Adds `GET /api/v1/dashboard/weekly-revenue` (optional `weekStart` query parameter) and updates `openapi.json` additively; existing endpoints remain unchanged.
- **Database / Migrations:** None — read-only queries against existing tables. Unique title and customer keys support deduplication and joins; neither receivable table has an `issued_at` index declared in the repository schema or migrations. The under-3-second dashboard target with the complete history remains to be measured.
- **Security:** Enforces revocable session authentication (`401` Problem Details with `WWW-Authenticate: Bearer`) and role authorization allowing only `MANAGER` and `FINANCE` (`403` Problem Details for `SELLER` and `ADMIN`); validates query inputs and serializes responses through Zod schemas.
- **Observability:** Uses existing structured HTTP request logging (`pino-http`) without logging financial payloads, tokens, or personal data.
- **Documentation:** Adds OpenSpec artifacts under `openspec/changes/s2-07-revenue-dashboard/` and (at closure) `docs/changes/s2-07-revenue-dashboard.md`.
