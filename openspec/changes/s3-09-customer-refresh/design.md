## Context

See proposal.md - Why. The customer card is served by the `customers` module from the synchronized copy (`customers` and `receivables` tables). The 30-minute synchronization lives in the `erp-sync` module: it reads every ERP list, validates each record, converts it (`erpCustomerSchema` and `erpReceivableSchema` from `src/shared/erp/erp-schemas.ts`), and writes only changed rows in one transaction under the portfolio advisory lock, then reconciles seller links (`src/shared/database/customer-portfolio.ts`). Modules must not import each other, so anything both modules need lives in `src/shared`.

ERP facts used here (ERP OpenAPI at `https://pta-erp-api.onrender.com/openapi.json`):

- `GET /v1/clientes/{codigo}` returns one customer by its code (our `erpId`, for example `C0003`).
- `GET /v1/titulos?cliente=<codigo>&pagina=&tamanho=` lists receivables. The spec does not state that `cliente` is the customer code. **Confirmed on 2026-12-10 with real calls** (three requests, counts only recorded): `cliente=C0003` answered `200` with `total` 6, one page, and every record's `cliente` equal to `C0003`; an unknown code (`ZZ9999`) answered `200` with `total` 0; `GET /v1/clientes/C0003` answered `200` with `codigo` equal to `C0003`. The filter is still re-checked on every record (D5), so a change on the ERP side can never attach another customer's receivables.
- There is no endpoint for a single receivable.

## Goals / Non-Goals

**Goals:**

- One customer refreshed with a bounded number of ERP calls, through the existing ERP client.
- All-or-nothing: no partial write, no delete, on any failure.
- A stored "read at" time per customer that only moves forward and that never lets older data replace newer data, whichever path (refresh or synchronization) writes last.

**Non-Goals:**

- Cross-instance coordination of simultaneous refreshes (the API runs as one Railway instance).
- Detecting receivables deleted in the ERP.
- Changing what the synchronization reads, how it validates, or which rows it considers changed.

## Decisions

### D1. Route and composition inside `customers`

`POST /api/v1/customers/:id/refresh` is added to the existing customers router, behind the same `requireRole("SELLER", "MANAGER", "FINANCE")` guard. A new `CustomerRefreshService` in the customers module composes the existing `CustomersService.readCard`: it reads the card first (which applies the role check, the portfolio scope and the shared `404`, before any ERP call), refreshes, then reads the card again so the answer is exactly the card the `GET` would give. The card is computed twice per refresh; that costs two small queries and keeps one source of truth for authorization and for the card.

_Rejected:_ a separate authorization path for the refresh (could drift from the card's rule); returning a card built from the ERP payload (would bypass the stored state and the RN-01 calculation).

### D2. Conversion shared through `src/shared/erp/erp-records.ts`

The conversion from a validated ERP customer or receivable to stored fields (status maps, plain dates as midnight UTC, field renames) moves from `erp-sync.service.ts` to `src/shared/erp/erp-records.ts` (`customerFromErp`, `receivableFromErp`). The synchronization calls the same functions in the same places, so its behavior is unchanged; its existing unit and integration tests are the guard. The refresh uses the same functions.

_Rejected:_ importing from `erp-sync` (modules must not import modules); a second copy of the conversion (two rules for one record).

### D3. Separate ERP client instance with fewer attempts and a shorter timeout

The refresh uses `createErpClient` (same back-off, same `Retry-After` handling, same 429/5xx retry rule, same safe error shape), with `maxAttempts: 2` and `timeoutMs: min(ERP_REQUEST_TIMEOUT_MS, 20 000)`. The synchronization keeps five attempts and the full timeout. A user waits on this request, so one retry is the trade-off between surviving a single blip and a bounded wait. Each ERP call takes at most 20 s + a wait of at most 60 s (the client's `Retry-After` cap) + 20 s = 100 s; a refresh makes at least two calls (customer, first receivables page), so a typical worst case (two `429` with a 60 s `Retry-After`) is about two minutes, and the theoretical bound is about 100 s per call. Tests inject a fake ERP through a new `createApp` option.

### D4. Reading: customer, then receivable pages, all validated before any write

1. `GET /v1/clientes/{erpId}` with `erpCustomerSchema`.
2. `GET /v1/titulos?cliente={erpId}&pagina=N&tamanho=50` with a strict page schema of `erpReceivableSchema`, following `totalPaginas` from the first page, bounded at 20 pages (1 000 receivables; the largest customer today has far fewer).

Unlike the synchronization, which drops one bad record and stores the rest (`PARTIAL`), a refresh rejects the whole read when any record is invalid: the user asked for this customer's exact state, and a partial set of receivables would show a wrong available credit.

### D5. Error mapping (ERP failures to Problem Details)

| ERP outcome                                                                                                                 | Answer |
| --------------------------------------------------------------------------------------------------------------------------- | ------ |
| `ErpError` `timeout` or `network`; `http` with status `429` or `>= 500`                                                     | `503`  |
| `ErpError` `http` with another status (for example `404` when the code no longer exists)                                    | `502`  |
| `ErpError` `invalid-response`; customer `codigo` differs from `erpId`; a receivable of another customer; more than 20 pages | `502`  |

The detail is generic (`The ERP is unavailable. Try again later.` / `The ERP returned data that could not be used.`). No ERP path, status, request id or field name reaches the client. Any other error keeps going to the global handler (`500`).

### D6. One in-process refresh per customer: join, not `409`

The service keeps a `Map<customerId, Promise>` of refreshes in progress. A second request for the same customer, after passing its own authorization, awaits the same promise and then reads its own card (the card depends on the caller's role through `newOrder`). The entry is removed when the promise settles, success or failure.

_Why join over `409`:_ a double click or two users on the same customer get the fresh data instead of an error, no extra ERP call is spent, and the web needs no special case. The contract keeps `409` unused.

_Limit:_ with several API instances, two instances could each read once. The write path stays correct (D7); only the ERP quota pays.

### D7. Storage: `erp_refreshed_at` and the "never older" rule

New nullable column `customers.erp_refreshed_at TIMESTAMP(3)` (`Customer.erpRefreshedAt`). It records the time the ERP read **started** (a conservative "data at least this fresh").

_Why not reuse `updatedAt`:_ `updatedAt` changes on any write of the row, including writes that do not come from reading the ERP (the portfolio reconciliation sets it whenever a seller account is registered or renamed) and on synchronizations that found no change it does not change at all. It answers "when was this row last written", not "when was this data read from the ERP", so it would show both false freshness and false staleness.

Write rules, both under the existing portfolio advisory lock (`lockCustomerPortfolio`), so the check and the write are atomic against each other:

- **Refresh:** in one transaction, lock, then read the stored `erpRefreshedAt`. If it is later than this refresh's read start, write nothing (the stored data is newer) and answer the stored card. Otherwise update the customer by id with the ERP fields and `erpRefreshedAt`, upsert every receivable by `erpId` (as the synchronization does), and reconcile the seller link for the customer's new ERP seller name (`reconcileCustomerPortfolio(transaction, name)`), since the ERP seller may have changed.
- **Synchronization:** `applyChanges` receives the run's read start and the codes of the customers read successfully. Inside its transaction, after the lock, it drops from the changes every customer, and every receivable of a customer, whose `erpRefreshedAt` is later than the run's read start, then sets `erpRefreshedAt` to the run's read start for the codes read where it is `null` or earlier, with a raw `UPDATE` of that column only, so `updated_at` keeps meaning "row content written". Everything else in the run is as before.

_Rejected:_ refusing a refresh with `409` while a synchronization runs (a 30-minute cycle would make the button fail at random); a separate refresh log table (one more join for every card read, for one timestamp).

Migration `20261210120000_s3_09_customer_erp_refreshed_at`: `ALTER TABLE "customers" ADD COLUMN "erp_refreshed_at" TIMESTAMP(3);`. Additive and nullable: old code ignores it, existing rows read `null` until the next synchronization fills them.

### D8. Card field

`customerCardSchema` gains `erpRefreshedAt: z.iso.datetime().nullable()`, always present. The refresh answers the same schema. Adding a property to a response is compatible for existing clients.

### D9. Logging

One `info` line per refresh with `customerId` (UUID), `outcome` (`refreshed`, `kept-newer`), `durationMs`; one `warn` line on an ERP failure with `customerId`, `errorKind` and, when present, the ERP HTTP status. ERP record values, codes, names and CNPJs are never logged; the ERP client already logs only the path without the query.

## Risks / Trade-offs

- [Each refresh spends two or more calls of the shared ERP quota] → refreshes of one customer are joined (D6); the global per-IP rate limit (100/min) still applies; one retry only (D3).
- [Worst-case latency of about two minutes when the ERP answers `429` with a long `Retry-After` on both calls, up to about 100 s per call in theory] → bounded by two attempts, the 20 s timeout and the client's 60 s cap; the web keeps a loading state and sets no short fetch timeout.
- [Several API instances would each run their own refresh] → the "never older" rule keeps data correct; only quota is spent.
- [Synchronization now writes `erp_refreshed_at` on every read customer every 30 minutes] → the stamp is one SQL `UPDATE` that sets only that column, so `updated_at` of unchanged rows stays as it was (the existing synchronization test "leaves unchanged rows untouched" keeps passing).
- [A customer deleted in the ERP answers `404` there] → the refresh answers `502` and keeps the stored data; the synchronization keeps it as well.

The cross-module rule of D7 is recorded in ADR-0020 (`docs/adr/0020-record-customer-erp-read-time-and-never-store-older-data.md`).

## Migration Plan

1. Deploy runs `prisma migrate deploy`, adding the nullable column.
2. The first synchronization after deploy fills the column for every customer it reads.
3. Rollback: the previous release ignores the column; leave it in place (never rewrite an applied migration).
