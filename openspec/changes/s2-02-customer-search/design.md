## Context

See `proposal.md` for motivation and scope, and `specs/customer-search` and `specs/customer-card` for the behavior.

Current state that shapes the approach:

- `customers` holds the synchronized ERP copy: `erp_id` (unique), `name`, `cnpj`, `city`, `state`, `segment`, `status` (`ACTIVE`, `BLOCKED`, `INACTIVE`, `PROSPECT`), `credit_limit_cents`, `erp_seller_name` and `seller_id`. Indexes exist on `cnpj` (b-tree), `seller_id` and `erp_id` (unique). `receivables` holds `erp_id`, `installment`, `amount_cents`, `due_date`, `paid_at` and `status` (`PAID`, `OPEN`, `OVERDUE`), indexed by `customer_id`.
- **CNPJ storage: digits only.** The ERP mapping accepts only `^\d{14}$` (`src/shared/erp/erp-schemas.ts`), and `erp-sync` stores the value unchanged. The contract seed (`prisma/seed-contracts.ts`) writes 14 digits (for example `61636375000137`), and the historical pipeline also normalizes to 14 digits (`data/pipeline/cleaners.py`, `normalize_cnpj`) but never writes `customers`. `prisma/seed.ts` creates no customer. No writer stores punctuation.
- `seller_id` is the portfolio link kept by `src/shared/database/customer-portfolio.ts` (ADR-0008): exact ERP seller name, role `SELLER`, or empty.
- Portfolio scope today: `orders` lets anyone who is not `MANAGER` reach only `customer.sellerId === actor.id`, and answers `404` otherwise. `triage` builds `"all"` for `MANAGER` and `{ sellerId }` for anyone else, and puts it in the `where` of every query, before the `take`. Both rely on the route guard to keep other roles out.
- `getAvailableCreditCents` (`src/shared/credit/available-credit.ts`) subtracts every receivable whose status is not `PAID`.
- The Recife calendar day rule (ADR-0007) is implemented twice, in `contracts` (`contract-dates.ts`) and in `overdue-customers` (`recifeCalendarDay`, `storedUtcCalendarDay`). Modules cannot import each other.
- `createRoleGuard(...roles)` authenticates, checks the role and exposes `{ id, role, erpSellerName }` through `getRequestIdentity`.

## Goals / Non-Goals

**Goals:**

- A new isolated module `src/modules/customers/` (schemas, OpenAPI, router, service, repository), wired in `src/app/create-app.ts`, depending only on `src/shared`.
- The portfolio scope is built once from the session and is part of every database query of the module, so the result limit and the `404` both apply after the scope.
- One source for the available credit: the shared `getAvailableCreditCents`.
- An injected clock (`now: () => Date`) for days overdue, as in `contracts` and `overdue-customers`.

**Non-Goals:**

- Changing `orders`, `triage`, `overdue-customers`, the portfolio rule or the ERP sync.
- Moving the Recife day helpers to `src/shared` (see D6).
- Full-text or trigram search.

## Decisions

### D1: Scope from the role, with `SELLER` as the only scoped role

- **Choice:** `scopeFor(identity)` returns `{ sellerId: identity.id }` for `SELLER` and `"all"` for `MANAGER` and `FINANCE`. The route guard is `requireRole("SELLER", "MANAGER", "FINANCE")`.
- **Rationale:** the existing pattern `role !== "MANAGER"` (orders, triage) would scope `FINANCE` as a seller and show them nothing, which contradicts RN-08 as stated in this task. The service itself does not protect against other roles: every role other than `SELLER` gets "all", and every role other than `FINANCE` may order (an active customer). Today only the route guard in `create-app.ts` keeps `ADMIN`, and any future role, out. A possible follow-up is an explicit allow-list in the service that throws for an unlisted role.
- **Alternatives rejected:** copying the triage `customerScope` (wrong for `FINANCE`); importing it from `triage` (modules must not import modules); a shared scope helper in `src/shared` (worth it once a third consumer exists, but that refactor touches `orders` and `triage`, out of scope).

### D2: Search query

- **Choice:** one `findMany` with `where: { ...scope, OR: [nameContains, erpIdStartsWith, cnpjStartsWith?] }`, `orderBy: [{ name: "asc" }, { erpId: "asc" }]`, `take: 20` (100 and no `OR` for an empty query). Name uses `contains` with `mode: "insensitive"`; code uses `startsWith` with `mode: "insensitive"`; the CNPJ condition is added only when the service finds a CNPJ prefix (`SearchCriteria.cnpjPrefix`), as `cnpj: { startsWith: cnpjPrefix }`. The service sets `cnpjPrefix` only when the text is made only of digits and the characters `.`, `/`, `-` and space, and has at least 1 digit (`SEARCH_RULES.minQueryLength`, the only minimum: `minCnpjDigits` no longer exists); any other text, such as `C009`, `Loja 24h` or `55,7`, leaves it `null` and is never turned into digits. The query schema trims `q`, and the service returns `[]` without querying when it has exactly 1 character.
- **Rationale:** stored CNPJs are digits only (see Context), so stripping the punctuation from the query is enough to compare only digits on both sides; no SQL function on the column is needed. `OR` in one query returns each customer once. Ordering and limit match `triage`.
- **Alternatives rejected:** `regexp_replace` on `cnpj` (needed only if punctuation could be stored, and it defeats any index); three queries merged in memory (needs de-duplication and a second sort, and the limit becomes harder to apply after the scope).

### D3: Performance without a migration

- **Choice:** no new index. The `seller_id` index narrows a seller's search; `name` `contains` (`ILIKE '%…%'`) scans the scoped rows, and the `erp_id` and `cnpj` prefix filters are `ILIKE 'text%'` and `LIKE 'digits%'`.
- **Rationale:** the ERP has about 120 customers today; a sequential scan of 5,000 rows takes milliseconds, far under the 2-second budget. An integration test seeds 5,000 customers and asserts each search mode answers in under 2 seconds.
- **Alternatives rejected:** a `pg_trgm` GIN index (a migration and an extension for a table this size; reconsider if the customer base grows by orders of magnitude).

### D4: Card read and amounts

- **Choice:** one read of the customer, within the scope, with its seller (`id`, `name`) and its receivables whose status is not `PAID` (`erpId`, `installment`, `amountCents`, `dueDate`, `status`). A missing or out-of-scope row both return `null` from the repository, and the service throws the same `HttpProblem(404, "Not Found", "The requested resource was not found.")` used by `orders`. The service:
  - computes `credit.availableCents = getAvailableCreditCents(creditLimitCents, receivables)`;
  - splits the same receivables by due day against the Recife current day: before today is overdue, today or later is open;
  - sums each group, so `creditLimit - open - overdue = available` always holds;
  - lists overdue receivables with `daysOverdue`, ordered by days overdue descending, then receivable number.
- **Rationale:** the unpaid set is exactly the one `getAvailableCreditCents` uses, so the three amounts always agree. The due date, not the ERP status, splits open from overdue, because the stored status can lag behind the calendar between synchronizations; this matches `overdue-customers` (D3 of `s2-08-overdue-customers`).
- **Alternatives rejected:** splitting by `status` (`OPEN` versus `OVERDUE`) (stale between syncs, and a receivable could be "overdue" with a future due date); a second credit formula in the module (forbidden by the task).

### D5: Card response shape

```
{
  id, erpId, name, cnpj, city, state, segment,
  status: "ACTIVE" | "BLOCKED" | "INACTIVE" | "PROSPECT",
  seller: { id, name } | null,
  erpSellerName: string | null,
  credit: { limitCents, openCents, overdueCents, availableCents },
  overdueReceivables: [{ erpId, installment, amountCents, dueDate, daysOverdue }],
  newOrder: { allowed: boolean, reason: "customer-not-active" | "role-cannot-order" | null },
  risk: null
}
```

- `newOrder.reason` reuses the identifier of the `409` that `POST /api/v1/orders` already returns (`urn:distrilux:problem:customer-not-active`), so the web shows one message for both.
- `risk` is declared as `null` in the Zod schema and OpenAPI. The risk data now exists (table `churn_risks` from S2-05, linked by `customer_code` = `erpId`, with `band`, `mainReason` and `calculatedAt`), but in this change `risk` stays `null`: filling it belongs to a later change (F27, sprint 3). The planned shape `{ band, mainReason } | null` does not include the calculation date. A client that already handles `null` keeps working.
- The search answers `{ customers: [...] }`, the same envelope as `{ products: [...] }` on `GET /api/v1/products`. Each result carries the same identity fields as the card plus `seller`, without amounts, so the search query does not read receivables.
- **Alternatives rejected:** declaring the risk object now (filling it is outside this change); omitting `risk` (the web would need a contract change to read it); the `code` name used by `overdue-customers` (the `orders` and `triage` contracts say `erpId`).

### D6: Recife day helpers duplicated locally

- **Choice:** a small `customer-dates.ts` in the module with the same two helpers as `overdue-customers` (Recife calendar day of `now()`, UTC calendar day of a stored date) and a day difference.
- **Rationale:** ADR-0007 states that moving the helpers to `src/shared` is a separate decision. Doing it here would touch two other modules.
- **Trade-off:** a third copy of the rule. Follow-up: promote the helpers to `src/shared` in a change of its own and update ADR-0007.

### D7: Strict query and params

- **Choice:** `z.strictObject({ q: z.string().trim().max(100).default("") })` for the search query and `z.strictObject({ id: z.uuid() })` for the card path parameters. A `q` with a NUL character is rejected by the same schema, after the trim, because PostgreSQL does not accept it in a text parameter. An unknown query parameter answers `400` on the search; the card does not read the query string.
- **Rationale:** makes it explicit that no parameter can choose a portfolio, and matches `overdue-customers`. A malformed `id` answers `400` to everyone; this depends only on the input and reveals nothing about any customer.

### D8: No ADR

The module reuses ADR-0008 (portfolio link), ADR-0007 (Recife day) and ADR-0001 (cents) without changing them, and adds no dependency, migration or cross-cutting rule. If the squad lead answers A1 or A2 differently in a way that changes the portfolio rule for other features, record an ADR then.

### D9: The customer rules accept only the three reading roles

The route guard admits `SELLER`, `MANAGER` and `FINANCE`. The service also checks the role: `SELLER` reads its portfolio, `MANAGER` and `FINANCE` read every customer, and any other role is refused with `403` before the repository is called. Without this, a role added later, or a looser guard, would read every customer by default. The HTTP behavior does not change, because the guard already answers `403` to `ADMIN`.

## Assumptions for the squad lead to confirm

These are written into the specs as proposed defaults. They were not confirmed before the Red phase, by decision of the developer: they go to the pull request description to be confirmed in the review, and a change then updates the specs and the tests.

- **A1. Who calls each route.** Both routes: `SELLER`, `MANAGER`, `FINANCE` (`200`); `ADMIN` gets `403`, as on `orders` and `overdue-customers`; no session gets `401`. Confirm that `ADMIN` should not search customers.
- **A2. Customers without a seller.** A customer whose `seller_id` is empty (no account matches its ERP seller name) is invisible to every `SELLER` (absent from search, `404` on the card) and visible to `MANAGER` and `FINANCE`, with `seller: null` and its stored `erpSellerName`. This matches `triage` and ADR-0008 ("a customer whose seller has no account is visible to no seller").
- **A3. Search size and order.** At most 20 results, ordered by name then customer code, with no pagination. The web asks the user to refine the text when 20 come back. The list of an empty query holds at most 100 (A4).
- **A4. Empty and short queries.** After trimming, an empty `q` (missing included) lists the customers of the caller's scope, at most 100, so the screen opens with a list (requested by the squad lead after the first delivery, which returned an empty list). A text of 1 character is searched like any other (the minimum, `SEARCH_RULES.minQueryLength`, is 1 and is the only minimum, for the name, the code and the CNPJ digits); it was 2 until the client asked for the search from the first character. A 1-character search is broad, so the 20-result limit applies and the user refines the text. A query over 100 characters returns `400`. The ERP has about 120 customers, so the list of a manager or finance can be cut by the limit.
- **A5. Prefix match of the code and the CNPJ.** Requested by the client in a meeting, replacing the earlier rules (exact code, CNPJ "contains" from 4 digits). The customer code matches when it starts with the text, ignoring case, so "C00" and "c00" find "C009". The CNPJ matches when its stored digits start with the digits of the text, from 1 digit, so "55", "55.7" and "557" find "55794120000100" and "794" does not. The CNPJ rule applies only to a text made only of digits and `.`, `/`, `-` and spaces; a text with a letter, a comma or an underscore is not turned into digits. Results are ordered by name, not by relevance, so a complete code is not necessarily first.
- **A6. Paid receivables.** The card does not show paid receivables, neither in a list nor in any amount. Open receivables appear only as the open amount; only overdue receivables are listed.
- **A7. Due today.** A receivable due on the current Recife day is open, not overdue, as in `overdue-customers`.
- **A8. New order action.** `FINANCE` never gets the action (reason `role-cannot-order`), because only `SELLER` and `MANAGER` build orders (`orders` guard). The web hides or disables it for that reason. For `SELLER` and `MANAGER`, only a status other than `ACTIVE` disables it; low or negative available credit does not, since drafts are allowed and credit is checked on send (S2-04).
- **A9. Unknown query parameters.** Only the search rejects them, with `400` (D7). `GET /api/v1/customers/:id` ignores them; they change neither the card nor the scope.
- **A10. Accents in the name search (decided: option 1).** Should typing "eletrica" find "Elétrica Suape ME"? Decision (2026-12-04): no. The name search stays as specified, ignoring case only, and this is recorded as known limit L3. The analysis below is kept for the review.

  What the database supports today:
  - No migration installs a PostgreSQL extension, sets a collation, or adds a normalized or generated column. No code in `src/` or `data/` folds accents.
  - The `postgres:17-alpine` image used by `docker-compose.yml`, the integration tests (`tests/support/test-database.ts`) and `pnpm test:container` ships the `unaccent` and `pg_trgm` extensions, available but not installed. The production database is not described in this repository ("the image is provider-neutral", `README.md`), so whether `CREATE EXTENSION` is allowed there is unknown.
  - Prisma's `contains` with `mode: "insensitive"` becomes `ILIKE`. It folds case, and folds `É` to `é` only when the database's character-type locale is not `C` (the image default is `en_US.utf8`). It never folds `é` to `e`. So today "elétrica" and "ELÉTRICA" find "Elétrica Suape ME", and "eletrica" does not.

  Options and their cost:
  - **Option 1, no accent folding (current spec).** No cost. Users must type the accent, or a shorter fragment without it ("suape", "tric"). The web can hint this.
  - **Option 2, the `unaccent` extension.** An additive migration `CREATE EXTENSION IF NOT EXISTS unaccent`, and the name criterion compares `unaccent(name) ILIKE unaccent(pattern)`. Costs: Prisma cannot apply a function to a column, so the search query becomes raw SQL (`$queryRaw`) with hand-escaped `%`, `_` and `\` in the pattern, and its result is no longer typed by Prisma; the extension needs the `CREATE` privilege in every environment, which must be confirmed with whoever runs production; `unaccent()` is not immutable, so it cannot back an index without a wrapper function (a full scan of 5,000 rows is still far under 2 seconds, see D3). Every test database uses the same image, so the behavior is testable. Only this module changes.
  - **Option 3, a normalized column written by the application.** A migration adds `customers.search_name` (lower case, accents removed in JavaScript with `normalize("NFD")`), backfilled once, and written by every customer writer: `erp-sync` and `prisma/seed-contracts.ts`. The search keeps Prisma's typed `contains` and needs no extension. Costs: a schema migration with a backfill, changes to the ERP synchronization and the seed (outside this change's module and scope), and a column that is wrong if a future writer forgets it. A generated column cannot use `unaccent` (not immutable), so the database cannot keep it in sync by itself.
  - **Option 4, fold accents in memory.** Read every customer of the caller's scope and filter in JavaScript. No migration and no raw SQL, but every search reads the whole scope (up to every customer for `MANAGER` and `FINANCE`), and the 20-result limit is applied in memory. Acceptable for 120 customers, and it degrades linearly as the base grows.
  - Later, if the customer base grows by orders of magnitude, `pg_trgm` with an immutable `unaccent` wrapper allows an index for either option 2 or 3. Not needed now.

  Decision: option 1 in this change. If the squad lead asks for accent folding in the review, option 2 (the `unaccent` extension, one additive migration) is the way to change it: it keeps the work inside this module. That change would first update the name-criterion requirement and its scenarios ("eletrica" finds "Elétrica Suape ME", and the reverse) and add a migration task. The CNPJ and code criteria are not affected.

## Open questions for the squad lead

- **Zero and negative receivable amounts.** They are listed (when overdue) and summed into the open, overdue and available amounts exactly as they come from the ERP. Should the card treat them differently?

## Known limits

These limits stay in this change. Repeat them in the pull request.

- **L1. The request log contains the search text.** `pino-http` logs `request.url`, which includes `q`: a CNPJ, a customer code or a company name. The same already happens for `GET /api/v1/products?q=`. The module itself never logs the search text or customer data. CNPJs and company names identify companies, not natural persons, but a name such as "João da Silva ME" can carry a person's name. The error response also repeats the requested URL, search text included, in `instance`, and an unexpected error (`500`) logs the error object, which may contain the searched text (not tested). Removing query strings from the request log is a global logger change for every route, left to a separate change if the squad lead asks for it.
- **L2. Receivables issued before 2026-10-01 are missing.** As recorded in `available-credit`, the ERP copy has no receivable issued before 2026-10-01, and the card does not read `historical_receivables`. An older unpaid receivable is therefore missing from the open amount, the overdue amount and the overdue list, and the available credit is overstated by its amount.
- **L3. The name search does not fold accents (A10, option 1).** Typing without the accent does not match an accented name: "eletrica" does not find "Elétrica Suape ME". A fragment without accents still does ("suape", "tric"), and typing the accent in any case does ("elétrica", "ELÉTRICA"). If the squad lead asks for it in the review, option 2 of A10 (the `unaccent` extension, one additive migration) changes it.
- **L4. A text of digits can match by name, code and CNPJ at once.** A text such as "55" is a CNPJ text, a possible code start and a possible part of a name, so the result is the union of the three. The result is capped at 20 and ordered by name, so when more than 20 customers match, the one the user meant may be left out and the text must be refined. A text with a letter, such as "C009", is never compared with CNPJs.

## Observations outside this change

- **`%`, `_` and `\` in other searches.** Prisma passes these characters to `ILIKE` unescaped: in the name and code filters of this module `%` and `_` act as wildcards and `\` is not matched literally (checked against PostgreSQL, 2026-12-04), which the `customer-search` spec forbids. The product search of `orders` and the name lookup of `triage` use the same `contains` filter, so they probably behave the same way. They were not tested, and this change does not touch them.
- **NUL byte in other searches.** PostgreSQL rejects a NUL byte in a text parameter, which on the customer search answered `500` instead of `400` (the `customer-search` spec requires `400`). The product search of `orders` and the lookup of `triage` probably fail the same way. They were not tested, and this change does not touch them.

## Risks / Trade-offs

- **[Overdue amounts can differ from the overdue dashboard]** `overdue-customers` treats a receivable as unpaid when `paid_at` is empty; this card (and `getAvailableCreditCents`) when `status` is not `PAID`. If the ERP ever sends a receivable with a payment date and a non-`PAID` status, or the opposite, the two screens disagree. → Mitigation: the card follows the credit rule so its three amounts always add up; the inconsistency is reported to the squad lead.
- **[Stale data]** The card reflects the last synchronization, not the live ERP. → The web can show the last sync time from `GET /api/v1/sync/status`, which every role can read; out of scope here.
- **[Third copy of the Recife day rule]** → Follow-up change described in D6.

## Migration Plan

No database migration. Deployment adds two routes; rollback removes them. `openapi.json` is regenerated with `pnpm openapi:generate`.
