---
change_id: s3-09-customer-refresh
date: 2026-12-10
status: in-progress
owners: [Benja]
tags: [customers, erp, f03, s3-09, rn-08, rn-14, rn-15, refresh]
related_adrs: [ADR-0020, ADR-0002, ADR-0003, ADR-0008]
openspec_change: openspec/changes/s3-09-customer-refresh/
---

# Refresh one customer from the ERP on demand

## Objective

The customer card (F03) shows a synchronized copy of the ERP that can be 30 minutes old and does not say how old it is. This change lets a user bring one customer up to date from the ERP on demand and shows on the card when its ERP data was read.

## Change made

- `POST /api/v1/customers/:id/refresh` (no body) in the `customers` module. `CustomerRefreshService` reads the card first (role, portfolio and `404` of the card, before any ERP call), reads `GET /v1/clientes/{codigo}` and every page of `GET /v1/titulos?cliente={codigo}`, validates all of it, writes it in one transaction, and answers the card read again from the database.
- The ERP-to-database conversion of customers and receivables moved from `erp-sync.service.ts` to `src/shared/erp/erp-records.ts` (`customerFromErp`, `receivableFromErp`), used by both the synchronization and the refresh. The synchronization's own tests are unchanged and still pass.
- Additive migration `20261210120000_s3_09_customer_erp_refreshed_at`: nullable `customers.erp_refreshed_at` (`Customer.erpRefreshedAt`).
- The synchronization passes its run start and the codes it read to `applyChanges`, which, under the portfolio lock, leaves out customers (and their receivables) refreshed after the run started, and stamps `erp_refreshed_at` with a single-column `UPDATE` (so `updated_at` of unchanged rows does not move).
- `customerCardSchema` gained `erpRefreshedAt` (ISO date-time or `null`), served by `GET /api/v1/customers/:id` and by the refresh.
- The refresh uses its own instance of the existing ERP client (`createErpClient`): same back-off, `Retry-After` and 429/5xx handling, with 2 attempts and a timeout of `min(ERP_REQUEST_TIMEOUT_MS, 20 s)`. `createApp` accepts `customerRefreshErp` so tests inject a fake ERP.
- ERP `cliente` filter confirmed with real calls on 2026-12-10 (counts only; recorded in design.md): `cliente=C0003` returned 6 receivables, all of `C0003`; an unknown code returned 0.

## Resulting behavior

- A seller refreshes customers of their portfolio; manager and finance refresh any customer; admin gets `403`; no session gets `401`; a customer of another portfolio, an unlinked customer (for a seller) or an unknown ID gets the card's `404` and the ERP is not called.
- Success answers `200` with the full card: new registration, receivables upserted, available credit recomputed by `src/shared/credit` (RN-01, unchanged), and `erpRefreshedAt` set to the time the ERP read started.
- A receivable paid in the ERP is stored as paid and leaves the open/overdue amounts and the credit deduction. Stored receivables that the ERP no longer returns are kept.
- If the ERP now names another seller, the customer is relinked in the same transaction; a seller who lost the customer that way gets `404` after the data was stored.
- ERP timeout, no response, 429 after the retries or 5xx: `503` Problem Details, nothing written. Another ERP status (for example `404`), an invalid record, a different customer code, a receivable of another customer or more than 20 pages: `502` Problem Details, nothing written. No ERP path, status or field reaches the client.
- Two refreshes of the same customer at the same time share one ERP read; both answer `200` (each with the card of its own role). `409` is not used.
- If the stored data was read after this refresh started (a synchronization or another instance wrote newer data), the refresh writes nothing and answers the stored card.
- The synchronization stamps `erpRefreshedAt` on every customer it read and never replaces a customer refreshed after the run started.

## Impact

- **API (web contract):** new `POST /api/v1/customers/{id}/refresh`; new always-present nullable field **`erpRefreshedAt`** in `CustomerCard`. No `409`: a concurrent refresh joins the one in progress. `openapi.json` regenerated.
- **Database:** one additive nullable column; existing rows read `null` until the first synchronization after deploy.
- **ERP quota:** each refresh spends at least 2 calls of the shared key (customer + one per receivables page), up to 2 attempts each.
- **Synchronization:** one extra `SELECT` and one `UPDATE` per run inside the existing transaction; results, counts and changed rows are as before, except customers refreshed during the run are left out.
- **Logs:** one `info` line per refresh (`customerId`, `outcome`, `durationMs`), one `warn` on ERP failure (`customerId`, `outcome`, `errorKind`, `status`). No ERP record values. The existing ERP client retry log carries the request path without the query, which for the customer read includes the customer code (a company code, not personal data).
- **Risks:** see design.md "Risks / Trade-offs" (quota, worst-case latency of about two minutes with a long `Retry-After` on both ERP calls, bounded at about 100 s per call, multi-instance joins).

## Validations executed

TDD evidence. The user waived the per-phase confirmation checkpoint for this task (deadline the same day); each phase was still run and recorded.

**Red** (tests written before production code; the two new production files existed only as stubs throwing `Not implemented`, so every failure is on an assertion):

- `pnpm exec vitest run src/shared/erp/erp-records.test.ts src/modules/customers/` → `Test Files 4 failed (4)`, `Tests 34 failed | 32 passed (66)`. Failures: `expected Error: Not implemented to be an instance of HttpProblem`, `expected [ Array(14) ] to deeply equal [ Array(15) ]` (card fields), refresh path `expected undefined to be defined`.
- `pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-customer-refresh.integration.test.ts src/modules/erp-sync/erp-sync.integration.test.ts src/app/create-app-customers.integration.test.ts` → `Failed Tests 21`: `expected 404 to be 200` (route missing), `expected undefined to be null` (`erpRefreshedAt`), `expected [ undefined, undefined, undefined ] to deeply equal [ 2026-11-27T10:00:00.000Z, …]` (synchronization stamp), `PrismaClientValidationError` (column missing). The `401`/`403` scenarios passed already, since the role guard precedes the route.

**Green:**

- `pnpm exec vitest run src/shared/erp/erp-records.test.ts src/modules/customers/ src/modules/erp-sync/` → `Test Files 10 passed (10)`, `Tests 163 passed (163)`.
- Same integration command → first run `1 failed | 131 passed`: the test asserted that the body had no `/v1/`, but the Problem `instance` legitimately is `/api/v1/...`; the assertion was narrowed to the ERP path `/v1/titulos` (test fix, no production change). Rerun → `Test Files 4 passed (4)`, `Tests 132 passed (132)`.
- Mid-Green finding: a seller's refresh can move the customer to another seller (ERP seller changed). The spec was updated first (scenario "A refresh moves the customer out of the seller's portfolio") and an integration test added; it passed on its first run, because the relink was already part of the write.

**Refactor** (no behavior change: lint fixes in tests, Prettier, `SyncedReceivable` became an alias of the shared `ErpReceivableFields`, `openapi.json` regenerated):

- `pnpm exec vitest run src/shared/erp/ src/modules/customers/ src/modules/erp-sync/` → `Test Files 16 passed (16)`, `Tests 307 passed (307)`.
- Integration command above → `Test Files 4 passed (4)`, `Tests 132 passed (132)`.
- `pnpm openapi:generate` then `pnpm openapi:check` → exit 0.

**Gates:**

- `pnpm format:check` → fails on 509 files only because of CRLF line endings in the Windows checkout; `pnpm exec prettier --check --end-of-line auto .` → `All matched files use Prettier code style!`
- `pnpm verify` → exit 0: `tsc --noEmit` clean, `eslint .` clean, unit `Test Files 71 passed (71)`, `Tests 1322 passed (1322)`, architecture `Tests 3 passed (3)`, `openspec validate --all --strict` `Totals: 37 passed, 0 failed (37 items)` (includes `change/s3-09-customer-refresh`), `openapi:check` and `skills:check` passed.
- `pnpm test:coverage` → exit 0, `Tests 1322 passed (1322)`, `All files 97.95 % statements | 95.65 % branches | 98.73 % functions | 97.87 % lines` (thresholds 90/85/90/90).
- `pnpm build` → exit 0.
- `pnpm test:integration` (Docker) → exit 0, `Test Files 38 passed (38)`, `Tests 751 passed (751)`, 375 s.
- `openspec validate s3-09-customer-refresh --strict` → `Change 's3-09-customer-refresh' is valid`.
- `pnpm test:container` → Not applicable: no change to the Docker image, health checks or startup; the migration is additive and runs through the existing `prisma migrate deploy`.

## Related artifacts

- Proposal: `openspec/changes/s3-09-customer-refresh/proposal.md`
- Specification: `openspec/changes/s3-09-customer-refresh/specs/customer-refresh/spec.md`
- Design: `openspec/changes/s3-09-customer-refresh/design.md`
- Tasks: `openspec/changes/s3-09-customer-refresh/tasks.md`
- ADR: `docs/adr/0020-record-customer-erp-read-time-and-never-store-older-data.md` (new, proposed). ADR evaluation: a new per-customer data contract (`erp_refreshed_at`) and an invariant binding every ERP writer (never store older data, same lock) cross the `customers` and `erp-sync` modules, which meets the "data contract" and "compatibility invariant" triggers of `docs/adr/README.md`.
- Related: ADR-0002, ADR-0003, ADR-0008.

## Usage

```http
POST /api/v1/customers/{id}/refresh
Authorization: Bearer <session token>   (or the session cookie)
```

No body. `200` → the `CustomerCard`, with `erpRefreshedAt` for the "Showing data from …" label. `502`/`503` → show "could not update, showing data from {erpRefreshedAt of the card already on screen}". `404` after a seller's refresh means the customer left their portfolio.

## Implementation notes

- The join of simultaneous refreshes is per API instance (in-memory map); several instances stay correct thanks to ADR-0020 but each spends ERP quota.
- Receivables deleted in the ERP are not detected (the synchronization does not detect them either).
- The time recorded is the start of the read, not its end; for a synchronization it is the run's start.
- A run's `recordsChanged` still counts the rows of a customer it left out because a refresh was newer; the count is informational only.
- The change is not archived; archiving needs its own explicit confirmation.
