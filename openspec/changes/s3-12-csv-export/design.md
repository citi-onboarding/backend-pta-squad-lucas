## Context

See `proposal.md` for motivation, scope and the history of this change (CSV first, Excel `.xlsx` after), and `specs/list-export/spec.md` for the behavior.

Current state that shapes the approach:

- **Customer search.** `GET /api/v1/customers` sits behind `requireRole("SELLER", "MANAGER", "FINANCE")` in `src/app/create-app.ts`. `CustomersService` builds the scope from the session (`scopeFor`: a seller gets `{ sellerId }`, manager and finance `"all"`, any other role `403`) and asks `CustomersRepository.searchCustomers(scope, criteria, limit)`, which puts the scope in the `where` before the `take` and orders by name, then customer code. An empty `q` lists the scope, a `q` shorter than 2 characters answers no customer, and a longer one searches. The query schema is strict.
- **My orders.** `GET /api/v1/orders/mine` sits behind `requireRole("SELLER", "MANAGER")`. `OrderTrackingService.list` asks `OrderTrackingRepository.list(actor, { customerId, status, after, take })`, which combines the ownership rule of ADR-0015 with the filters in one `AND`, newest first. The total shown is `erpTotalCents ?? totalCents`. The query schema is strict and also takes `cursor`.
- **Labels.** The back held no Portuguese status labels before this change. The web holds them in `src/features/customers/lib/texts.ts` (`statusLabels`) and `src/features/orders/lib/order-status-labels.ts` (`orderStatusLabels`).
- **Days.** ADR-0007: "today" is the day in America/Recife.
- **Dependencies.** `CONTRIBUTING.md` asks to review every new dependency, versions are pinned exactly in `package.json`, `pnpm-workspace.yaml` pins patched transitive packages with `overrides` when `pnpm audit` reports them, and dependency build scripts stay blocked unless approved. No rule requires a prior approval, and there is no license-check script. `docs/adr/README.md` asks for an ADR when a change introduces a significant dependency.

## Goals / Non-Goals

**Goals:**

- Each export reuses the guard, the scope, the query rules and the repository query of the screen it exports, so a change to the screen's access or search changes the export too.
- One spreadsheet helper in `src/shared/spreadsheet/` with no module import; each module declares its own columns and labels.
- One place that turns columns and rows into a file, so the visual finish of a later round (colors, logo) is added there without touching the modules.
- The row limit applied by the database after the scope, with one extra row read to tell whether the file was cut.

**Non-Goals:**

- Streaming the response; 5,000 short rows fit in memory.
- A shared label table across modules.
- Any visual finish beyond a bold header and fitted column widths.

## Decisions

### D1. Routes inside the existing routers, before the ID routes

`GET /export` goes into `createCustomersRouter` before `/:id`, and `GET /mine/export` into `createOrdersRouter` before `/mine/:id`. Both inherit the router's `accessGuard`, so the export can never admit a role the screen refuses. _Rejected:_ a separate export router with its own guard, which could drift from the screen's.

### D2. Same service, same scope, larger limit

`CustomersService.exportList(reader, text)` runs the same search path as `search` (one private `find`, same `scopeFor`, same minimum length, same criteria) with the export limit instead of 100 or 20. `OrderTrackingService.exportList(actor, { customerId, status })` calls the same `repository.list` with no cursor. Both read `EXPORT_READ_LIMIT` (5,001) rows and pass them to `cutAtExportLimit`, which keeps 5,000 and tells whether the file was cut. _Rejected:_ a `COUNT` query, which costs a second round trip and can disagree with the read under concurrent writes.

### D3. Query schemas derived from the screen's

The customer export takes `customerSearchQuerySchema` as is. The order export takes `orderTrackingQuerySchema` without `cursor`, still strict, so `cursor` answers `400` instead of being ignored: a cursor would suggest a partial file.

### D4. Spreadsheet helper in `src/shared/spreadsheet/`

`buildSpreadsheet(sheetName, columns, rows)` receives the worksheet name, the columns (a header and a function from a row to a cell) and the rows, and returns the `.xlsx` bytes. A cell is one of four kinds, built by `textCell`, `reaisCell`, `dateCell` and `wholeNumberCell`; `null` is an empty cell. The helper also holds `EXPORT_MAX_ROWS`, `EXPORT_READ_LIMIT`, `cutAtExportLimit`, `exportFileName(base, now, truncated)` and `XLSX_CONTENT_TYPE`. `src/shared/http/spreadsheet-response.ts` sends the file, and `src/shared/http/spreadsheet-openapi.ts` describes it. Styling lives only in `buildSpreadsheet`, so a later round changes one function. The CSV helper (`src/shared/csv/`, BOM, quoting, `;`) is removed with its tests.

### D5. Text cells are written as text and guarded

`textCell` always yields a string value, and `buildSpreadsheet` writes it as a plain string: `exceljs` writes a string as a shared string, never as a formula, also when it starts with `=` (a formula needs an explicit `{ formula }` value, which the helper never builds). On top of that, a text gets a leading `'` when it matches `^(?:[\t\r]|[\s\p{Cc}]*[=+\-@])`, as in the CSV version, because a user may copy the value into another tool. Control characters other than tab, line feed and carriage return are removed first: XML 1.0 cannot hold them, and the file would not open. After the guard, a carriage return is written as a line feed: XML reads a bare carriage return as a line feed, so `exceljs` cannot keep it, and the first Green run showed a leading `\r` coming back as `\n`. The `'` is part of the text and is visible in the cell; this is the requested behavior. Numbers and dates never get it.

### D6. Amounts, dates and numbers

- **Amounts:** `reaisCell(cents)` writes `cents / 100` as a number with the format `#,##0.00`; Excel in Portuguese shows `12.500,00`. Cents must be a safe integer.
- **Dates:** `dateCell(instant)` writes the calendar day of the instant in America/Recife as a date at UTC midnight of that day, with the format `dd/mm/yyyy`. A workbook date has no time zone and `exceljs` converts a `Date` by its UTC value, so UTC midnight of the Recife day is read back as that day, whatever the server time zone.
- **ERP order number:** `wholeNumberCell` writes it as a number with the format `0`, so it sorts as a number and is shown without separators. Codes and the CNPJ stay text.

### D7. Minimal formatting

The header row is bold. Each column is as wide as its longest shown value (header included) plus 2 characters, at least 10 and at most 60 characters. The shown length of an amount is the length of its `12.500,00` form, and of a date 10.

### D8. Values as the screen shows them

The CNPJ is written with the mask the web uses (`00.000.000/0000-00`) as text, which also keeps leading zeros; a stored CNPJ that is not 14 digits is written as stored. A customer without a seller has an empty seller cell, and an order without an ERP number an empty number cell. Status labels are copied from the web into each module (`customers.export.ts`, `order-export.ts`), since modules cannot import each other.

### D9. Library: `exceljs` 4.4.0

Chosen with the author of the idea on 2026-12-09, pinned exactly at `4.4.0`, as a runtime dependency only. The tests read the file back with the same library.

| Candidate                                 | License    | Size and dependencies                                                                                                                     | Maintenance                                                                                                       | Outcome                                                                                                                                                           |
| ----------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exceljs` 4.4.0                           | MIT        | 21.8 MB unpacked; 9 direct dependencies (`archiver`, `unzipper`, `jszip`, `saxes`, `tmp`, `uuid`, `dayjs`, `fast-csv`, `readable-stream`) | Last stable release 2023-10-19                                                                                    | **Chosen.** Reads and writes, with bold fonts, number formats, column widths and images (for the logo of a later round), so tests read back with the same library |
| `write-excel-file` 4.1.10                 | MIT        | 2.3 MB; `fflate` and `archiver-node` (about 9 more)                                                                                       | Very active: four releases in the four days before the choice                                                     | Rejected: writes only; reading needs `read-excel-file`, which does not expose styles. Image support not confirmed                                                 |
| `.xlsx` built in code with `fflate` 0.8.4 | MIT        | No dependency of its own                                                                                                                  | Active                                                                                                            | Rejected: the format would be maintained here, and reading back would still need another library                                                                  |
| SheetJS `xlsx` 0.18.5                     | Apache-2.0 | 7.5 MB, 7 dependencies                                                                                                                    | The npm release is stale since 2022, with known advisories; newer releases are published only on the vendor's CDN | Rejected: unpatched on the registry the repository uses; styles need the paid edition                                                                             |
| `xlsx-populate` 1.21.0                    | MIT        | `jszip`, `sax`, `cfb`, `lodash`                                                                                                           | No release since 2020-03                                                                                          | Rejected: unmaintained                                                                                                                                            |

**Accepted risk:** `exceljs` has had no stable release since 2023 and brings older transitive packages. It is wrapped by `buildSpreadsheet`, so replacing it changes one file.

**Installation checks.** `pnpm add exceljs@4.4.0 --save-exact` reported no ignored build script, so `allowBuilds` needs no new entry. `pnpm audit` went from 39 findings before the install (none related to `exceljs`) to 41: high GHSA-2756-j7rr-9464 (`unzipper` ≤0.12.3, Zip Slip) and moderate GHSA-w5hq-g745-h8pq (`uuid` <11.1.1). A third, moderate GHSA-c6wh-w8c3-cv3g (`glob`), was already reported through other tools; `exceljs` only adds paths to it.

### D10. Patched transitive packages through `overrides`

Two options were weighed: pin the patched releases with `overrides` in `pnpm-workspace.yaml`, as the repository already does for `fast-uri` and `brace-expansion`, or accept the advisories in `auditConfig.ignoreGhsas` with a reachability note. Neither advisory is reachable from this use: `unzipper` is used only by the streaming workbook reader, which the code does not use, and `uuid` only as `v4()` without a buffer, in conditional formatting, which the code does not use.

**Applied: `overrides`** (`unzipper: 0.12.4`, `uuid: 11.1.1`), because it removes the vulnerable code instead of documenting it. After `pnpm install`, `pnpm audit` reports 39 findings again, the same as before the install, with no high finding through `exceljs`; only the moderate `glob` finding keeps `exceljs` paths. Writing and reading a workbook still work, as the tests that read the file back prove, and so does the conditional-formatting path that calls `uuid`. The fallback (`ignoreGhsas`) was not needed.

### D11. ADR

`docs/adr/README.md` asks for an ADR when a change introduces a significant dependency. `exceljs` is a runtime dependency with a large transitive tree, needs security overrides, and is no longer actively released: a choice that future contributors need to understand and that is costly to reverse once more lists use it. It is recorded in ADR-0021. The CSV version needed no ADR; the rest of this change stays local and follows the existing layering.

## Risks / Trade-offs

- [`exceljs` without a stable release since 2023] → Wrapped by one shared function; `pnpm audit` in CI-equivalent runs; ADR-0021 names the exit route.
- [The overrides move `unzipper` and `uuid` one major release past what `exceljs` asks for] → The tests write and read real workbooks; the conditional-formatting path was checked by hand.
- [The labels are copied from the web and can drift] → Each label table is typed by the status enum, so a new status fails the typecheck; the spec lists the texts and the tests assert them.
- [A seller with more than 5,000 customers or orders gets a cut file] → The `-incompleto` suffix tells them; the screen's filters narrow the export.
- [The request log keeps the URL, which holds `q`] → Unchanged from the customer search, which already logs the same URL; the file content is never logged.
- [The `'` is visible in a guarded cell] → Requested behavior; it only appears on texts that start with a formula character.
- [The web link of the CSV version expects `.csv`] → The browser takes the name from `Content-Disposition`; the web change must be reviewed against the new extension.
