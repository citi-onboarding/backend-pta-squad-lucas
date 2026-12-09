## Why

Sellers, managers and finance need to take the customer list and the "My orders" list into a spreadsheet, with the same search and filters they applied on the screen (S3-12, Sprint 3 extra). Today the API only answers these lists as paged JSON for the screens, so a user has to copy rows by hand.

## What Changes

- Add `GET /api/v1/customers/export`: the customers the customer search returns for the same `q`, in the same order and under the same access and portfolio scope (RN-08), as a CSV file without pagination.
- Add `GET /api/v1/orders/mine/export`: the orders "My orders" lists for the same `customerId` and `status` filters, in the same order and under the same authorship scope, as a CSV file without pagination.
- Limit each file to 5,000 rows after the user's scope. A cut file is named with the suffix `-incompleto`; the CSV itself carries no warning row.
- Write each file with a header row, `;` as separator, UTF-8 with a byte order mark, RFC 4180 quoting, status labels in Portuguese as the screens show them, dates as `dd/mm/aaaa` and amounts in reais as `12.500,00` converted from cents (RN-13).
- Guard every text cell against formula injection with a leading `'`.
- Name the file `clientes-AAAA-MM-DD.csv` or `pedidos-AAAA-MM-DD.csv` with the current day in America/Recife (ADR-0007).
- Register both routes in OpenAPI and regenerate `openapi.json`.

No existing route changes.

### In scope

- The two read-only routes, their Zod query validation, their role allow-list (the same guard as the screen they export), the CSV format, the row limit and the file name.
- A CSV helper in `src/shared/` that both modules use without importing each other.
- Integration tests through the whole app with real sessions and PostgreSQL, unit tests of the CSV helper and OpenAPI tests.

### Out of scope (non-goals)

- The customer credit column, order items and the order status history.
- Other lists (churn risk, overdue customers, contracts, dashboard) and other formats (XLSX, PDF).
- Asynchronous or e-mailed exports, streaming larger files, or a configurable row limit.
- Any change to the access rules of the customer search or of "My orders".
- Any database migration.
- The web download button (tracked in `web-pta-squad-lucas`).

## Capabilities

### New Capabilities

- `list-export`: Downloading the customer list and the "My orders" list as a CSV file that holds what the screen shows for the same search and filters, limited to the user's scope.

### Modified Capabilities

None. The customer search and "My orders" keep their behavior; the export follows them.

## Impact

- **Business:** users take their own lists into a spreadsheet without retyping them. A seller still only reaches their own portfolio and their own orders (RN-08).
- **API:** two new `GET` routes that answer `text/csv`; `openapi.json` changes additively. `/export` is registered before `/:id` and `/mine/export` before `/mine/:id`, so neither is read as an ID.
- **Database / migrations:** none. Reads the same tables as the customer search and "My orders".
- **Security:** session required (`401`), the role allow-list of each screen (`403`), the scope taken from the session only (unknown query parameters answer `400`), formula-injection guard in every text cell, Problem Details errors without internal detail, `Cache-Control: no-store` on a file that holds customer data.
- **Observability:** the existing request log only (method, URL, status, request ID). No new log line; the CSV content is never logged.
- **Documentation:** this OpenSpec change and `docs/changes/s3-12-csv-export.md`. No ADR expected (see design D8).
