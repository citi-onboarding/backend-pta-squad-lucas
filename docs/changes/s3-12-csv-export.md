---
change_id: s3-12-csv-export
date: 2026-12-09
status: in-progress
owners: [Benja]
tags: [customers, orders, export, csv, security, s3-12]
related_adrs: []
openspec_change: openspec/changes/s3-12-csv-export/
---

# Export the customer list and "My orders" as CSV

## Objective

Let users download the customer list and the "My orders" list as a CSV file that holds what the screen shows for the same search and filters, limited to their own scope (S3-12, Sprint 3 extra).

## Change made

- `GET /api/v1/customers/export` in the `customers` module, registered before `/:id`. It sits behind the same role guard as the customer search and runs the same search path (`CustomersService.find`, shared by `search` and `exportList`) with the same scope (RN-08), query schema and order, and a limit of 5,000 rows.
- `GET /api/v1/orders/mine/export` in the `orders` module, registered before `/mine/:id`. It sits behind the same role guard as "My orders" and calls the same repository list with the ownership rule (ADR-0015), the `customerId` and `status` filters, no cursor and the export limit. Its query schema is the "My orders" schema without `cursor`.
- `src/shared/csv/csv.ts`: `toCsv` (byte order mark, `;`, CRLF, RFC 4180 quoting, formula guard), `csvLiteral` for cells the export formats itself, `formatReais`, `formatRecifeDate`, `csvFileName`, `CSV_EXPORT_MAX_ROWS`, `CSV_EXPORT_READ_LIMIT` and `cutAtExportLimit`. `src/shared/http/csv-response.ts` sends the file; `src/shared/http/csv-openapi.ts` describes it in OpenAPI. No module import.
- `customers.export.ts` and `order-export.ts` map rows and hold the Portuguese status labels copied from the web screens.
- `OrderTrackingService` receives the app clock, for the date of the file name.
- `openapi.json` regenerated with both paths.

## Resulting behavior

- Customer export: `401` without a session, `403` for `ADMIN`, a CSV for `SELLER` (own portfolio only), `MANAGER` and `FINANCE` (every customer, unlinked ones included). `q` narrows the file as the search does; any other parameter answers `400`.
- Order export: `401` without a session, `403` for `FINANCE` and `ADMIN`, a CSV for `SELLER` and `MANAGER` with the orders "My orders" lists for them, newest first. `customerId` and `status` filter; `cursor` or an unknown status answers `400`.
- At most 5,000 data rows, taken after the scope and filters. A cut file is named `clientes-AAAA-MM-DD-incompleto.csv` or `pedidos-AAAA-MM-DD-incompleto.csv`; the CSV carries no warning row.
- `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="clientes-AAAA-MM-DD.csv"` (or `pedidos-…`) with the day in America/Recife, `Cache-Control: no-store`. Body: UTF-8 byte order mark, header row, one CRLF-ended row per record.
- Customer columns: `Código;Nome;CNPJ;Situação;Vendedor`. CNPJ masked as `00.000.000/0000-00`, status as "Ativo", "Bloqueado", "Inativo" or "Prospecto", empty seller for a customer without one.
- Order columns: `Número no ERP;Código do cliente;Nome do cliente;Data de criação;Situação;Total`. Empty ERP number while there is none, creation date as `dd/mm/aaaa` in America/Recife, status as the web labels it ("Enviado ao ERP", "Rascunho", …), total as shown on the screen (ERP total once accepted) in reais as `12.500,00`.
- A text cell starting with `=`, `+`, `-` or `@`, also after leading whitespace or control characters, or starting with a tab or carriage return, gets a leading `'`. Dates and amounts never do.
- Errors answer Problem Details without internal detail; no partial CSV.

## Impact

- **API:** two new `GET` routes answering `text/csv`; `openapi.json` changes additively. No existing route, schema or response changes. `/export` and `/mine/export` are matched before the ID routes.
- **Database:** no migration. The exports read the same tables and indexes as the customer search and "My orders"; each reads at most 5,001 rows.
- **Security and privacy:** access and scope are the screens' own, taken from the session; strict Zod query validation; formula-injection guard; `Cache-Control: no-store`. No new log line; the CSV body is never logged. The existing request log keeps the URL, which holds `q`, exactly as the customer search already does.
- **Web:** the download button lives in `web-pta-squad-lucas`; it should read the file name from `Content-Disposition`.
- **Risk:** the status labels are copied from the web and can drift; each table is typed by the status enum and the tests assert every text.

## Validations executed

- Red, unit and OpenAPI: `pnpm exec vitest run src/shared/csv/csv.test.ts src/shared/http/csv-response.test.ts src/modules/customers/customers.openapi.test.ts src/modules/orders/order-tracking.openapi.test.ts`. The first run failed to import the missing `csv.js` and `csv-response.js` (wrong reason); after signature-only skeletons, 40 of 40 CSV tests failed on assertions (for example `expected '' to be '﻿Código;Nome\r\n…'`), and the 6 export OpenAPI tests failed with `expected undefined to be defined`.
- Red, integration: `pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-customer-export.integration.test.ts src/app/create-app-order-export.integration.test.ts`: `Tests 38 failed | 8 passed (46)`, failures on assertions (`expected 400 to be 200`, `expected undefined to be 'clientes-2026-12-09.csv'`). The 8 passing were guards the existing routes already answered: `401` and `403` on both exports, and `400` for `sellerId`, `cursor` and an unknown status.
- Green: the same unit command `Tests 59 passed (59)`; the same integration command `Tests 46 passed (46)`.
- Refactor: `pnpm exec vitest run src/shared/csv/csv.test.ts src/shared/http/csv-response.test.ts src/modules/customers src/modules/orders` `Tests 148 passed (148)`; the two export files plus `create-app-customers` and `create-app-order-tracking` integration files `Tests 193 passed (193)`; `pnpm typecheck` and eslint exit 0.
- `pnpm verify`: exit 0 — typecheck, lint, `Tests 1338 passed (1338)`, architecture `Tests 3 passed (3)`, `openspec validate --all --strict` `Totals: 37 passed, 0 failed`, `openapi:check` and `skills:check` pass.
- `pnpm test:coverage`: exit 0, `Tests 1338 passed (1338)`, all files 98.08% statements, 95.87% branches, 98.86% functions, 98.02% lines.
- `pnpm test:integration`: exit 0, `Test Files 39 passed (39)`, `Tests 775 passed (775)`.
- `pnpm build`: exit 0.
- `pnpm exec prettier --check --end-of-line auto` on the changed files: `All matched files use Prettier code style!`
- `pnpm exec openspec validate s3-12-csv-export --strict --no-interactive`: `Change 's3-12-csv-export' is valid`.
- `pnpm test:container`: Not applicable — no runtime delivery, migration, health check or Docker change.

## Related artifacts

- Proposal: `openspec/changes/s3-12-csv-export/proposal.md`
- Specification: `openspec/changes/s3-12-csv-export/specs/list-export/spec.md`
- Design: `openspec/changes/s3-12-csv-export/design.md`
- Tasks: `openspec/changes/s3-12-csv-export/tasks.md`
- ADR: Not applicable. The change adds two read routes that reuse existing access rules and a pure helper in `src/shared`, as the layering already prescribes; nothing is hard to reverse and no existing decision changes (design D8).

## Usage

- `GET /api/v1/customers/export?q=<text>` with a session cookie or bearer token.
- `GET /api/v1/orders/mine/export?customerId=<uuid>&status=<status>` with a session cookie or bearer token.
- The client saves the body under the name in `Content-Disposition`.

## Implementation notes

- The export reads 5,001 rows; the extra row only tells that the file was cut (`cutAtExportLimit`), so no `COUNT` query is needed.
- The export uses the same minimum text length as the search (`SEARCH_RULES.minQueryLength`), so a `q` shorter than that minimum answers a header-only file, and the export follows the search when the minimum changes.
- The customer code is written as text; a spreadsheet may still read a numeric-looking code as a number.
