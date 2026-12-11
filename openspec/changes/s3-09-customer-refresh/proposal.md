## Why

The customer card (F03) shows the synchronized copy of the ERP, which can be up to 30 minutes old. A seller about to promise a delivery, or finance checking a payment that just arrived, cannot wait for the next synchronization and has no way to know how old the data on screen is. Sprint 3 adds an "Update" button that reads one customer from the ERP on demand and says when the data shown was read.

## What Changes

- Add `POST /api/v1/customers/:id/refresh` (no body). The server reads from the ERP, at that moment, the registration of that one customer and all of that customer's receivables, writes them in one transaction and answers the complete customer card with the available credit recomputed by the existing shared calculation (RN-01, unchanged).
- Everything is read and validated before anything is written. An ERP failure (timeout, no response, rate limit exhausted, 5xx, unexpected status, invalid data) writes nothing, deletes nothing and answers an RFC 9457 Problem Details without internal details: `503` when the ERP is unavailable, `502` when the ERP answered something that cannot be used.
- Two refreshes of the same customer at the same time share one ERP read (RN-15): the second request waits for the first and answers the same refreshed card. No `409` is used.
- Record the time the stored ERP data of a customer was last read (`erpRefreshedAt`), filled both by the manual refresh and by the 30-minute synchronization.
- The customer card (`GET /api/v1/customers/:id`) gains the nullable `erpRefreshedAt` field, so the web can show "Showing data from [date and time]".
- Same access as the card (RN-08): a seller refreshes only customers of their own portfolio (another portfolio answers the card's `404`), manager and finance refresh any customer, admin is refused with `403`.
- Register the new route and the new card field in OpenAPI and regenerate `openapi.json`.

### In scope

- The refresh route, its authorization, error mapping, concurrency rule and OpenAPI contract.
- An additive, nullable column on `customers` for the refresh time, and its use by the synchronization.
- Sharing the existing ERP-to-database conversion of customers and receivables between the synchronization and the refresh, without changing the synchronization's conversion.
- Unit and PostgreSQL integration tests with a fake ERP.

### Out of scope (non-goals)

- Deleting stored receivables that the ERP no longer returns (the synchronization does not delete either).
- Refreshing products, orders, contracts or the churn risk.
- Any change to the available-credit calculation (RN-01) or to the portfolio link rule (ADR-0008).
- Coordinating simultaneous refreshes across several API instances (one instance today; see design).
- The web button and the "Showing data from" label (tracked in `web-pta-squad-lucas`).

## Capabilities

### New Capabilities

- `customer-refresh`: Reading one customer and its receivables from the ERP on demand, storing them atomically, reporting when each customer's ERP data was last read, and showing that time on the customer card.

### Modified Capabilities

None. `available-credit`, `customer-portfolio` and `erp-sync` keep their requirements; the synchronization only gains the recording of the read time, specified in `customer-refresh`.

## Impact

- **API**: new `POST /api/v1/customers/{id}/refresh`; new nullable `erpRefreshedAt` field in `CustomerCard` (additive for clients). `openapi.json` regenerated.
- **Database**: migration adding the nullable `erp_refreshed_at` column to `customers`. Additive and safe for deployed environments: existing rows read `null` until the next synchronization.
- **ERP**: each refresh spends at least two calls of the shared ERP key (customer, then one call per receivables page). Calls go through the existing ERP client, with its timeout, back-off and 429/5xx handling (RN-14, RN-15).
- **Business**: the card states how old its data is, and a user can bring it up to date before deciding.
- **Security**: same role guard and portfolio scope as the card; no request body; logs carry only the customer UUID, the outcome and the ERP error kind, never ERP record values.
- **Observability**: one log line per refresh with outcome and duration.
- **Documentation**: `docs/changes/s3-09-customer-refresh.md`; ADR evaluated in consolidation.
