---
change_id: s3-12-csv-export
date: 2026-12-09
status: in-progress
owners: [Benja]
tags: [customers, orders, export, xlsx, dependency, security, s3-12]
related_adrs: [ADR-0021]
openspec_change: openspec/changes/s3-12-csv-export/
---

# Export the customer list and "My orders" as an Excel file

## Objective

Let users download the customer list and the "My orders" list as a spreadsheet that holds what the screen shows for the same search and filters, limited to their own scope (S3-12, Sprint 3 extra).

History: the first version shipped a `;`-separated CSV (commit `249b3bf`). On 2026-12-09 the author of the idea asked for a real Excel `.xlsx` file instead, so that amounts and dates arrive as numbers and dates. **This change of scope is pending confirmation by the squad manager, Lucas.** The change ID is kept so the history stays in one place.

## Change made

- `GET /api/v1/customers/export` in the `customers` module, registered before `/:id`. It sits behind the same role guard as the customer search and runs the same search path (`CustomersService.find`, shared by `search` and `exportList`) with the same scope (RN-08), query schema and order, and a limit of 5,000 rows.
- `GET /api/v1/orders/mine/export` in the `orders` module, registered before `/mine/:id`. It sits behind the same role guard as "My orders" and calls the same repository list with the ownership rule (ADR-0015), the `customerId` and `status` filters, no cursor and the export limit. Its query schema is the "My orders" schema without `cursor`.
- `src/shared/spreadsheet/spreadsheet.ts` (second version): `buildSpreadsheet(sheetName, columns, rows)` returns the `.xlsx` bytes; `textCell`, `reaisCell`, `dateCell` and `wholeNumberCell` build typed cells; `exportFileName`, `EXPORT_MAX_ROWS`, `EXPORT_READ_LIMIT`, `cutAtExportLimit`, `formatReais` and `XLSX_CONTENT_TYPE`. It is the only file that imports `exceljs`, and the only place for styling. `src/shared/http/spreadsheet-response.ts` sends the file; `src/shared/http/spreadsheet-openapi.ts` describes it as a binary answer. No module import.
- `customers.export.ts` and `order-export.ts` declare their columns and hold the Portuguese status labels copied from the web screens.
- `OrderTrackingService` receives the app clock, for the date of the file name.
- New runtime dependency `exceljs` pinned at `4.4.0`, with `overrides` for `unzipper` 0.12.4 and `uuid` 11.1.1 in `pnpm-workspace.yaml` (design D9 and D10, ADR-0021).
- Removed with the CSV version: `src/shared/csv/` (byte order mark, quoting, `;` separator), `src/shared/http/csv-response.ts`, `src/shared/http/csv-openapi.ts`, their tests and `tests/support/csv-download.ts`. The tests read files through `tests/support/xlsx-download.ts`.
- `openapi.json` regenerated.

## Resulting behavior

- Customer export: `401` without a session, `403` for `ADMIN`, an Excel file for `SELLER` (own portfolio only), `MANAGER` and `FINANCE` (every customer, unlinked ones included). `q` narrows the file as the search does; any other parameter answers `400`.
- Order export: `401` without a session, `403` for `ADMIN`, an Excel file for `SELLER`, `MANAGER` and `FINANCE` with the orders "My orders" lists for them, newest first (since s3-08, every seller's orders for `MANAGER` and `FINANCE`). `customerId`, `sellerId` and `status` filter; `sellerId` only narrows the user's scope, so a seller never exports another seller's orders. `cursor` or an unknown status answers `400`.
- At most 5,000 data rows, taken after the scope and filters. A cut file is named `clientes-AAAA-MM-DD-incompleto.xlsx` or `pedidos-AAAA-MM-DD-incompleto.xlsx`; the worksheet carries no warning row.
- `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="clientes-AAAA-MM-DD.xlsx"` (or `pedidos-…`) with the day in America/Recife, `Cache-Control: no-store`.
- One worksheet, "Clientes" or "Pedidos". The header is the first row, in bold. Each column is as wide as its longest shown value plus 2 characters, between 10 and 60.
- Customer columns: `Código`, `Nome`, `CNPJ`, `Situação`, `Vendedor`, all text. CNPJ masked as `00.000.000/0000-00`, status as "Ativo", "Bloqueado", "Inativo" or "Prospecto", empty seller cell for a customer without one.
- Order columns: `Número no ERP` as a number (format `0`, empty while there is none), `Código do cliente` and `Nome do cliente` as text, `Data de criação` as a date formatted `dd/mm/yyyy` on the day in America/Recife (an order created at 23:00 in Recife stays on that day), `Situação` as text with the web label, `Total` as a number in reais (`1250000` cents is `12500`, `1050` is `10.5`) formatted `#,##0.00`, the ERP total once accepted.
- Every text cell is written as a string, never as a formula. A text starting with `=`, `+`, `-` or `@`, also after leading whitespace or control characters, or starting with a tab or carriage return, gets a leading `'`. Numbers and dates never do. Control characters a workbook cannot hold are left out, and a carriage return is written as a line feed.
- Errors answer Problem Details without internal detail; no partial file.

## Impact

- **API:** the two `GET` routes now answer `.xlsx` instead of `text/csv`; `openapi.json` declares the binary content type and the `Content-Disposition` header. Routes, parameters, access and errors are unchanged.
- **Web:** the download link in `web-pta-squad-lucas` must expect a `.xlsx` file; the browser takes the name from `Content-Disposition`.
- **Dependencies:** `exceljs` 4.4.0 (MIT, about 21.8 MB unpacked, no stable release since 2023-10, accepted risk). Installing it raised `pnpm audit` from 39 to 41 findings (high GHSA-2756-j7rr-9464 in `unzipper`, moderate GHSA-w5hq-g745-h8pq in `uuid`); the overrides bring it back to 39, with no high finding through `exceljs`. No dependency needed a build script, so `allowBuilds` is unchanged.
- **Database:** no migration. The exports read the same tables and indexes as the customer search and "My orders"; each reads at most 5,001 rows.
- **Security and privacy:** access and scope are the screens' own, taken from the session; strict Zod query validation; text never written as formulas plus the `'` guard; `Cache-Control: no-store`. No new log line; the file is never logged. The existing request log keeps the URL, which holds `q`, exactly as the customer search already does.
- **Risk:** the status labels are copied from the web and can drift; each table is typed by the status enum and the tests assert every text.

## Validations executed

Second version (`.xlsx`):

- Dependency: `pnpm audit` before the install `39 vulnerabilities found` (none through `exceljs`); `pnpm add exceljs@4.4.0 --save-exact` exit 0, no ignored build script; `pnpm audit` `41 vulnerabilities found`; after the overrides and `pnpm install`, `pnpm audit` `39 vulnerabilities found`, with only the moderate `glob` advisory keeping `exceljs` paths. A manual script wrote and loaded a workbook and wrote one with conditional formatting (the `uuid` path) on the overridden versions.
- Red, unit and OpenAPI: `pnpm exec vitest run src/shared/spreadsheet src/shared/http/spreadsheet-response.test.ts src/modules/customers/customers.openapi.test.ts src/modules/orders/order-tracking.openapi.test.ts`, with signature-only skeletons: `Tests 50 failed | 18 passed (68)`. 22 failures were the library refusing the empty skeleton file (`End of data reached … Corrupted zip ?`); the rest were assertions such as `expected '' to be '12.500,00'` and the OpenAPI `toMatchObject` on the `.xlsx` content.
- Red, integration: `pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-customer-export.integration.test.ts src/app/create-app-order-export.integration.test.ts`: `Tests 42 failed | 9 passed (51)`, failures on assertions (`expected 'text/csv; charset=utf-8' to be 'application/vnd.openxmlformats-office…'`, `expected 'clientes-…csv' to be 'clientes-….xlsx'`). The 9 passing were guards the routes already answered: `401`, `403` and `400`.
- Green: the first unit run gave `Tests 1 failed | 67 passed (68)`: a text starting with a carriage return came back from the file with a line feed (`expected '\'\ncmd' to be '\'\rcmd'`), because XML reads a bare carriage return as a line feed. The spec and design now say a carriage return is written as a line feed after the guard; that test expects it. Then unit `Tests 68 passed (68)` and integration `Tests 51 passed (51)`.
- Refactor: removed the CSV helpers; eslint first reported 19 errors in the new tests (non-null assertions and sparse arrays), fixed without changing behavior. Then `pnpm exec vitest run src/shared/spreadsheet src/shared/http src/modules/customers src/modules/orders` `Tests 161 passed (161)`, the two export integration files `Tests 51 passed (51)`, `tsc --noEmit` and eslint exit 0. `pnpm openapi:generate` and `pnpm openapi:check` exit 0.
- `pnpm verify`: exit 0 — typecheck, lint, `Tests 1344 passed (1344)`, architecture `Tests 3 passed (3)`, `openspec validate --all --strict` `Totals: 37 passed, 0 failed`, `openapi:check` and `skills:check` pass.
- `pnpm test:integration`: exit 0, `Test Files 39 passed (39)`, `Tests 780 passed (780)`.
- `pnpm test:coverage`: exit 0, `Tests 1344 passed (1344)`, all files 98.33% statements, 95.67% branches, 98.94% functions, 98.28% lines; `spreadsheet.ts` 100% statements and lines.
- `pnpm build`: exit 0.
- `pnpm exec prettier --check --end-of-line auto` on the changed files: `All matched files use Prettier code style!`
- `pnpm exec openspec validate s3-12-csv-export --strict --no-interactive`: `Change 's3-12-csv-export' is valid`.
- `pnpm test:container`: Not applicable — no runtime delivery, migration, health check or Docker change.

First version (CSV, commit `249b3bf`): Red unit 40 of 40 CSV tests failing on assertions after skeletons, Red integration `38 failed | 8 passed (46)`; Green `59 passed` and `46 passed`; `pnpm verify` `1338 passed`; `pnpm test:integration` `775 passed`; `pnpm build` exit 0.

## Related artifacts

- Proposal: `openspec/changes/s3-12-csv-export/proposal.md`
- Specification: `openspec/changes/s3-12-csv-export/specs/list-export/spec.md`
- Design: `openspec/changes/s3-12-csv-export/design.md`
- Tasks: `openspec/changes/s3-12-csv-export/tasks.md`
- ADR: [ADR-0021](../adr/0021-excel-exports-with-exceljs.md) — list exports are Excel files written with `exceljs` behind one shared function. It records a significant runtime dependency and its security overrides (design D11). The CSV version needed no ADR.

## Usage

- `GET /api/v1/customers/export?q=<text>` with a session cookie or bearer token.
- `GET /api/v1/orders/mine/export?customerId=<uuid>&status=<status>` with a session cookie or bearer token.
- The client saves the body under the name in `Content-Disposition`.

## Implementation notes

- The export reads 5,001 rows; the extra row only tells that the file was cut (`cutAtExportLimit`), so no `COUNT` query is needed.
- The export uses the same minimum text length as the search (`SEARCH_RULES.minQueryLength`), so a `q` shorter than that minimum answers a header-only file, and the export follows the search when the minimum changes.
- A date cell holds UTC midnight of the Recife day: a workbook date has no time zone and `exceljs` writes a date by its UTC value, so the day does not shift with the server time zone.
- `exceljs` writes a plain string as a shared string even when it starts with `=`; a formula needs an explicit `{ formula }` value, which the helper never builds. The tests check that the guarded cells hold no formula.
- The `'` of a guarded cell is part of the text and visible in Excel.
- The tests read the files back with `exceljs`; its global `Buffer` type no longer matches Node's, so the test readers cast the bytes when loading.
- Upgrading `exceljs` must recheck the two overrides and remove each one once `exceljs` asks for a patched release itself.

## Visual finish of the Excel file

The file opens as the approved prototype: a navy banner (rows 1 to 4) with the DistriLux logo, the title and a subtitle (export date, count, search, and a note when the file was cut at the limit); the header right below it in row 5 (navy, white, bold Arial, with an orange line under it); the records from row 6 in Calibri, with striped rows and fine borders; a spacer and a "Total" row with the count (and, in the orders file, the sum of the totals). The banner and header use Arial because it exists on Windows and Mac. Code, CNPJ and status are centered, names left, amounts right with a margin. The status cell is colored: green (customer Ativo; order Enviado ao ERP and Aprovado), red (customer Bloqueado; order Crédito bloqueado, Recusado, Erro de envio), amber (customer Inativo; order Enviando and Aguardando financeiro) and gray (Prospecto, Rascunho). The orders file ends with a footnote that tells Enviado ao ERP from Aprovado. The header is frozen, there are no filter buttons, and the grid is hidden. All of it lives in `src/shared/spreadsheet/spreadsheet.ts`; the logo is `logo.ts` (base64, no file to copy at build).

In the orders file, an order with no ERP number shows a centered dash (—), the same one the web order screen uses, instead of an empty cell.
