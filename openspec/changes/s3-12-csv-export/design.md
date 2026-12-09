## Context

See `proposal.md` for motivation and scope, and `specs/list-export/spec.md` for the behavior.

Current state that shapes the approach:

- **Customer search.** `GET /api/v1/customers` sits behind `requireRole("SELLER", "MANAGER", "FINANCE")` in `src/app/create-app.ts`. `CustomersService.search` builds the scope from the session (`scopeFor`: a seller gets `{ sellerId }`, manager and finance `"all"`, any other role `403`) and asks `CustomersRepository.searchCustomers(scope, criteria, limit)`, which puts the scope in the `where` before the `take` and orders by name, then customer code. An empty `q` lists the scope (limit 100), a `q` shorter than 2 characters answers no customer, and a longer one searches (limit 20). The query schema is strict.
- **My orders.** `GET /api/v1/orders/mine` sits behind `requireRole("SELLER", "MANAGER")`. `OrderTrackingService.list` asks `OrderTrackingRepository.list(actor, { customerId, status, after, take })`, which combines the ownership rule of ADR-0015 with the filters in one `AND`, newest first. The total shown is `erpTotalCents ?? totalCents`. The query schema is strict and also takes `cursor`.
- **Labels.** The back has no Portuguese status labels. The web holds them in `src/features/customers/lib/texts.ts` (`statusLabels`) and `src/features/orders/lib/order-status-labels.ts` (`orderStatusLabels`).
- **Days.** ADR-0007: "today" is the day in America/Recife.

## Goals / Non-Goals

**Goals:**

- Each export reuses the guard, the scope, the query rules and the repository query of the screen it exports, so a change to the screen's access or search changes the export too.
- One CSV helper in `src/shared/csv/` with no module import; each module maps its own rows and labels.
- The row limit applied by the database after the scope, with one extra row read to tell whether the file was cut.

**Non-Goals:**

- Streaming the response; 5,000 short rows fit in memory.
- A shared label table across modules.

## Decisions

### D1. Routes inside the existing routers, before the ID routes

`GET /export` goes into `createCustomersRouter` before `/:id`, and `GET /mine/export` into `createOrdersRouter` before `/mine/:id`. Both inherit the router's `accessGuard`, so the export can never admit a role the screen refuses. _Rejected:_ a separate export router with its own guard, which could drift from the screen's.

### D2. Same service, same scope, larger limit

`CustomersService.exportList(reader, text)` runs the same search path as `search` (same `scopeFor`, same minimum length, same criteria) with the export limit instead of 100 or 20. `OrderTrackingService.exportList(actor, { customerId, status })` calls the same `repository.list` with no cursor. Both read `CSV_EXPORT_MAX_ROWS + 1` rows: the extra one only tells that the file was cut and is dropped. _Rejected:_ a `COUNT` query, which costs a second round trip and can disagree with the read under concurrent writes.

### D3. Query schemas derived from the screen's

The customer export takes `customerSearchQuerySchema` as is. The order export takes `orderTrackingQuerySchema` without `cursor`, still strict, so `cursor` answers `400` instead of being ignored: a cursor would suggest a partial file.

### D4. CSV helper in `src/shared/csv/csv.ts`

Pure functions: `toCsv(header, rows)` (BOM, `;`, CRLF, RFC 4180 quoting, formula guard on every text cell), `csvLiteral(value)` for cells the export formats itself (dates and amounts), `formatReais(cents)`, `formatRecifeDate(instant)` and `csvFileName(base, now, truncated)`, plus `CSV_EXPORT_MAX_ROWS = 5000`. `src/shared/http/csv-response.ts` sets `Content-Type`, `Content-Disposition` and `Cache-Control` and sends the body. _Rejected:_ a CSV library, a new dependency for about fifty lines.

### D5. Formula guard

A text cell gets a leading `'` when it matches `^(?:[\t\r]|[\s\p{Cc}]*[=+\-@])`: one of `=`, `+`, `-`, `@` first or after only whitespace or control characters, or a tab or carriage return first (OWASP CSV injection). The `'` goes before the whole value, so leading spaces are kept. Dates and amounts are `csvLiteral` cells and never get it, so a negative amount stays a number in the spreadsheet. The guard runs before quoting, so a guarded value that also holds `;` or `"` is still quoted.

### D6. Amounts and dates

`formatReais` writes the cents as integer arithmetic (no floating point) with `.` as thousands separator and `,` before two decimal digits, and a leading `-` for a negative amount. Order creation dates are formatted as the calendar day in America/Recife (ADR-0007), as is the day in the file name.

### D7. Values as the screen shows them

The CNPJ is written with the mask the web uses (`00.000.000/0000-00`), which also keeps a spreadsheet from reading it as a number and dropping leading zeros; a stored CNPJ that is not 14 digits is written as stored. A customer without a seller has an empty seller field, and an order without an ERP number an empty number field. Status labels are copied from the web into each module (`customer-status-labels.ts`, `order-status-labels.ts`), since modules cannot import each other.

### D8. No ADR

The change adds two read routes that follow existing access rules and a local helper. Nothing is hard to reverse, no existing decision changes, and the only cross-module element is a pure helper in `src/shared`, which is what the layering already prescribes.

## Risks / Trade-offs

- [The labels are copied from the web and can drift] → Each label table is typed by the status enum, so a new status fails the typecheck; the spec lists the texts and the tests assert them.
- [A seller with more than 5,000 customers or orders gets a cut file] → The `-incompleto` suffix tells them; the screen's filters narrow the export.
- [The request log keeps the URL, which holds `q`] → Unchanged from the customer search, which already logs the same URL; the CSV body is never logged.
- [A spreadsheet that ignores the BOM shows accents wrong] → UTF-8 with BOM is the format Excel reads correctly; this is the requested format.
