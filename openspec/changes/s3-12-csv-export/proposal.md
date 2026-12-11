## Why

Sellers, managers and finance need to take the customer list and the "My orders" list into a spreadsheet, with the same search and filters they applied on the screen (S3-12, Sprint 3 extra). Today the API only answers these lists as paged JSON for the screens, so a user has to copy rows by hand.

## History of this change

- **First version: CSV.** The task asked for a `;`-separated CSV, with `.xlsx` out of scope. It was implemented and committed (`249b3bf`).
- **Second version: Excel `.xlsx` (2026-12-09).** The author of the idea asked for a real Excel file instead of CSV, so that amounts and dates arrive as numbers and dates and the spreadsheet opens formatted. **This change of scope is pending confirmation by the squad manager, Lucas.** Everything else in the first version stays: routes, access, scope, filters, row limit, file name rule, columns and labels.

The change ID `s3-12-csv-export` is kept so the history stays in one place.

## What Changes

- `GET /api/v1/customers/export` answers the customers the customer search returns for the same `q`, in the same order and under the same access and portfolio scope (RN-08), as an Excel `.xlsx` file without pagination.
- `GET /api/v1/orders/mine/export` answers the orders "My orders" lists for the same `customerId` and `status` filters, in the same order and under the same authorship scope, as an Excel `.xlsx` file without pagination.
- Each file is limited to 5,000 rows after the user's scope. A cut file is named with the suffix `-incompleto` before the extension.
- One worksheet per file, named "Clientes" or "Pedidos", with a bold header row and column widths fitted to the content up to a maximum. Amounts are numbers in reais formatted `#,##0.00`, dates are dates formatted `dd/mm/yyyy` on the calendar day in America/Recife, and codes, CNPJ and names are text. Status labels are in Portuguese as the screens show them.
- Every text cell is written as text, never as a formula, and a text that starts with `=`, `+`, `-` or `@` gets a leading `'`.
- The file is named `clientes-AAAA-MM-DD.xlsx` or `pedidos-AAAA-MM-DD.xlsx` with the current day in America/Recife (ADR-0007).
- A new runtime dependency, `exceljs` 4.4.0, writes the file (ADR-0021).
- Both routes are registered in OpenAPI as binary `.xlsx` answers, and `openapi.json` is regenerated.

### In scope

- The two read-only routes, their Zod query validation, their role allow-list (the same guard as the screen they export), the `.xlsx` content and minimal formatting, the row limit and the file name.
- A spreadsheet helper in `src/shared/` that both modules use without importing each other, built so that styling can be added later in one place.
- Integration tests through the whole app with real sessions and PostgreSQL, unit tests of the spreadsheet helper and OpenAPI tests, all reading the file back with the same library.

### Out of scope (non-goals)

- Colors, logo and any other visual finish beyond a bold header and fitted widths (a later round).
- The CSV format, which this change replaces.
- The customer credit column, order items and the order status history.
- Other lists (churn risk, overdue customers, contracts, dashboard) and other formats (PDF).
- Asynchronous or e-mailed exports, streaming larger files, or a configurable row limit.
- Any change to the access rules of the customer search or of "My orders".
- Any database migration.
- The web download button (tracked in `web-pta-squad-lucas`, which must follow the new file extension).

## Capabilities

### New Capabilities

- `list-export`: Downloading the customer list and the "My orders" list as an Excel file that holds what the screen shows for the same search and filters, limited to the user's scope.

### Modified Capabilities

None. The customer search and "My orders" keep their behavior; the export follows them.

## Impact

- **Business:** users take their own lists into a spreadsheet that opens formatted, without retyping them. A seller still only reaches their own portfolio and their own orders (RN-08).
- **API:** two `GET` routes answering `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`; `openapi.json` changes additively. `/export` is registered before `/:id` and `/mine/export` before `/mine/:id`, so neither is read as an ID. Against the CSV version, the content type and the file extension change; the web link must expect `.xlsx`.
- **Dependencies:** `exceljs` 4.4.0 (MIT) at runtime, with security overrides for two of its transitive packages (`unzipper` 0.12.4, `uuid` 11.1.1). See design D9 and ADR-0021.
- **Database / migrations:** none. Reads the same tables as the customer search and "My orders".
- **Security:** session required (`401`), the role allow-list of each screen (`403`), the scope taken from the session only (unknown query parameters answer `400`), text cells never written as formulas and guarded with a leading `'`, Problem Details errors without internal detail, `Cache-Control: no-store` on a file that holds customer data.
- **Observability:** the existing request log only (method, URL, status, request ID). No new log line; the file content is never logged.
- **Documentation:** this OpenSpec change, `docs/changes/s3-12-csv-export.md` and ADR-0021.
