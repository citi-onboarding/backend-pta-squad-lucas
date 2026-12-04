---
change_id: s2-02-customer-search
date: 2026-12-04
status: in-progress
owners: [Benjamim Bahia]
tags: [customers, search, f04, s2-02, rn-01, rn-02, rn-08, rn-13]
related_adrs: [ADR-0001, ADR-0007, ADR-0008]
openspec_change: openspec/changes/s2-02-customer-search/
---

# Customer search and customer card

> **Status:** In progress.

## Objective

Sellers, the commercial manager, and finance need to find a customer quickly and see, on one card, whether that customer can receive a new order and what it still owes (F04, backend part).

## Change made

- **New module `src/modules/customers`** (schemas, OpenAPI, router, service, repository, and date helpers), wired in `src/app/create-app.ts` behind `requireRole("SELLER", "MANAGER", "FINANCE")`.
- **`GET /api/v1/customers?q=`** searches by part of the name (any case), by exact customer code (any case), or by CNPJ digits when the text has at least 4 digits. `%`, `_`, and `\` are escaped, so they are plain text.
- **`GET /api/v1/customers/:id`** returns the card: identity, seller, credit amounts, overdue receivables, new order availability, and a reserved `risk` field.
- **Portfolio scope (`RN-08`).** Built from the session and part of every database query of the module, before the result limit. Only `SELLER` is scoped, by `customers.seller_id` (ADR-0008).
- **Available credit (`RN-01`)** comes from the shared `getAvailableCreditCents`. Amounts are integer cents (`RN-13`, ADR-0001).
- **Days overdue** use the calendar day in `America/Recife` (ADR-0007), through a local copy of the helpers, since modules cannot import each other.
- **Contract.** The Zod schemas validate query, params, and responses and generate `openapi.json`; `scripts/generate-openapi.ts` and `scripts/check-openapi.ts` import `customers.openapi.js`.
- No migration, dependency, or environment variable was added.

## Resulting behavior

- Without a valid session both routes answer `401`; `ADMIN` gets `403`.
- A seller finds and reads only the customers of their portfolio. A customer outside it, or without a seller, answers `404` like a customer that does not exist. `MANAGER` and `FINANCE` reach every customer.
- The search trims `q`. Fewer than 2 characters answer an empty list and more than 100 answer `400`. An unknown query parameter answers `400`.
- Results are ordered by name and then customer code, at most 20, each customer once. Customers of every status appear.
- On the card, any receivable that is not `PAID` is unpaid. It is overdue when its due day is before today in Recife, and open when it is due today or later. The available credit may be negative.
- The overdue list is ordered by days overdue, largest first, then by receivable number.
- A new order is unavailable with `role-cannot-order` for `FINANCE`, and with `customer-not-active` for a seller or manager when the customer is not `ACTIVE`. Credit does not block it.
- `risk` is always `null` until F27.
- A card ID that is not a UUID answers `400`. `GET /api/v1/customers/:id` ignores query parameters.

## Impact

- **API.** Two new read-only routes; `openapi.json` changes additively. No existing route changed.
- **Database.** No migration. Reads `customers`, `receivables`, and `users`.
- **Security.** Session and role allow-list, portfolio scope never taken from the request, identical `404` for missing and out of scope, and Problem Details errors without internal detail.
- **Privacy.** The module writes no log line. See L1 below for what the application logs around it.
- **Consumers.** The web screens are tracked in `web-pta-squad-lucas`.
- **Risk.** `overdue-customers` treats a receivable as unpaid when `paid_at` is empty, while this card uses `status` other than `PAID`. If the ERP sends the two out of step, the screens disagree.

## Validations executed

Run on 2026-12-04 on the finished production code (commit `11b0d11`), on Windows with Node 24 (the repository asks for Node 22):

| Command                                                                       | Result                                                                                                                       |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pnpm verify`                                                                 | exit 0: `Tests 629 passed (629)` in 49 files, 3 architecture tests, `Totals: 24 passed, 0 failed`, OpenAPI and skills checks |
| `pnpm test:coverage`                                                          | exit 0: `All files` (`src/shared` only) 97.56% statements, 95.58% branches, 98.03% functions, 97.48% lines                   |
| `pnpm test:integration`                                                       | `Test Files 29 passed (29)`, `Tests 428 passed (428)`                                                                        |
| `pnpm test:container`                                                         | `Production container smoke test passed.`                                                                                    |
| `pnpm build`                                                                  | exit 0                                                                                                                       |
| `pnpm openapi:check`                                                          | exit 0                                                                                                                       |
| `pnpm exec openspec validate s2-02-customer-search --strict --no-interactive` | `Change 's2-02-customer-search' is valid`                                                                                    |
| `pnpm format:check`                                                           | exit 1: `Code style issues found in 331 files`, from CRLF line endings on this checkout (`core.autocrlf=true`)               |
| `pnpm exec prettier --check . --end-of-line auto`                             | exit 0: `All matched files use Prettier code style!`                                                                         |

Coverage of `src/modules/customers` (the customers integration file, 49 tests at that point): 75/76 statements, 19/20 branches, 29/29 functions, 98.64% lines. The uncovered line is the `500` answer for a response that breaks its own schema. `pnpm test:coverage` itself measures only `src/shared`.

Run on 2026-12-04 after the characterization tests and the document updates (no production code changed):

- `pnpm typecheck` and `pnpm lint`: exit 0. `pnpm test:architecture`: `Tests 3 passed (3)`. `pnpm test`: `Tests 629 passed (629)`.
- Customers integration file with `TZ=UTC`: `Tests 60 passed (60)`. The full `pnpm test:integration` was not run again.
- `openspec validate s2-02-customer-search --strict` and Prettier (`--end-of-line auto`) on the touched files: passed.
- `pnpm openapi:check`: exit 1 on this checkout. A Git checkout rewrote `openapi.json` with CRLF line endings and the script compares the exact text; read with LF, the file matches the generated document.

## Related artifacts

- Proposal: `openspec/changes/s2-02-customer-search/proposal.md`
- Design: `openspec/changes/s2-02-customer-search/design.md`
- Tasks: `openspec/changes/s2-02-customer-search/tasks.md`
- Specifications: `openspec/changes/s2-02-customer-search/specs/customer-search/` and `specs/customer-card/`
- ADRs reused, unchanged: [ADR-0001](../adr/0001-sprint-1-data-model.md), [ADR-0007](../adr/0007-contract-day-time-zone-convention.md), [ADR-0008](../adr/0008-customer-portfolio-authorization.md)

## Usage

- Sign in as a seller, sales manager, or finance user, with the Bearer access token or the session cookie.
- `GET /api/v1/customers?q=<text>` answers `{ "customers": [...] }`. When 20 results come back, refine the text.
- `GET /api/v1/customers/<id>` answers the card of one customer, with the `id` taken from the search.

## Implementation notes

- **ADR assessment: no new ADR.** The change reuses ADR-0001 (cents), ADR-0007 (Recife day), and ADR-0008 (portfolio link) without changing them, and adds no migration and no dependency. The scope rule applies `RN-08` as stated, and the third local copy of the Recife day helpers is a reversible trade-off recorded in `design.md` (D6). If the squad lead changes A1 or A2 in a way that changes the portfolio rule for other features, record an ADR then.
- **Assumptions not confirmed.** A1 to A10 in `design.md` were not confirmed by the squad lead before the tests were written (task 1.2). They go to the pull request description to be confirmed in the review.
- **Known limits** (full text in `design.md`):
  - **L1.** The request log contains the search text. An error response repeats the URL in `instance`, and a `500` logs the error object, which may contain the searched text (not tested).
  - **L2.** Receivables issued before 2026-10-01 are missing, so the available credit can be overstated.
  - **L3.** The name search does not fold accents: "eletrica" does not find "Elétrica Suape ME".
  - **L4.** The digits of a customer code are also compared with CNPJs, so with more than 20 matches the exact code match may be left out.
- **Not covered by a test:** a query under 2 characters is not proven to skip the database; the use of `getAvailableCreditCents` is confirmed by reading the service; `400` for a malformed ID is tested only for a manager.
- **Possible follow-ups outside this change:** the `orders` product search and the `triage` name lookup probably treat `%` and `_` as wildcards (not tested).
- The card reads the last ERP synchronization, not the live ERP.
- The change is not archived. Archiving needs its own explicit confirmation.
