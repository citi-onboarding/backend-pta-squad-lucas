## Why

Sellers, the commercial manager and finance need to find a customer quickly and see, on one card, whether that customer can buy today: status, credit limit, what is still unpaid and what is overdue (F04). Today the API has no customer route at all, so the web cannot offer search or a card, and the seller portfolio rule (RN-08) is applied only inside orders and triage.

## What Changes

- Add `GET /api/v1/customers?q=` to search customers by part of the name (contains, case-insensitive), the start of the customer code (ERP code, starts with, case-insensitive) or the start of the CNPJ (digits only, when the query is made only of digits and CNPJ punctuation and has at least 1 digit), from the first character typed.
- Add `GET /api/v1/customers/:id` to return the customer card: status, segment, city, seller, credit limit, open amount, overdue amount, available credit (RN-01, computed by the existing shared calculation), the overdue receivables with amount, due date and days overdue, and whether the user can start a new order with the reason when not (RN-02).
- Apply the seller portfolio (RN-08) to both routes in the backend: a `SELLER` reaches only the customers linked to them, while `MANAGER` and `FINANCE` reach every customer. A customer outside the seller's portfolio answers exactly like a missing one.
- Reserve a `risk` field in the card, always `null` in this change, to be filled by the churn risk band and its main reason in sprint 3 (F27).
- Register the request and response schemas in OpenAPI and regenerate `openapi.json`.

### In scope

- The two read-only routes above, their Zod validation of query, params and responses, role authorization, portfolio scope, search limit and ordering, and the OpenAPI contract.
- OpenAPI and PostgreSQL integration tests, including a response-time check for the search.

### Out of scope (non-goals)

- Computing the risk band or its reason (F27, sprint 3).
- Accent-insensitive name search (design A10, known limit L3).
- Creating orders from the card: `POST /api/v1/orders` and its RN-02 check stay as they are; the card only reports whether the action is available.
- Calling the ERP: both routes read the synchronized copy only.
- Historical receivables loaded from spreadsheets (`historical_receivables`), contracts, order history and paid receivables on the card.
- Any change to the portfolio link rule (ADR-0008), to the ERP synchronization, or to the database schema.
- The web screens (tracked in `web-pta-squad-lucas`).

## Capabilities

### New Capabilities

- `customer-search`: Finding customers by part of the name, the start of the customer code or the start of the CNPJ within the caller's portfolio, with a bounded and ordered result list.
- `customer-card`: Showing one customer's commercial and credit situation within the caller's portfolio, including overdue receivables and whether a new order can be started.

### Modified Capabilities

None. `available-credit` and `customer-portfolio` are consumed as they are.

## Impact

- **Business:** a seller finds a customer of their portfolio and knows before building an order whether the customer is blocked, out of credit or overdue. Manager and finance see every customer.
- **API:** two new `GET` routes under `/api/v1/customers`; `openapi.json` changes additively. No existing route changes.
- **Database / migrations:** none. Reads `customers`, `receivables` and `users`. Existing indexes are enough for the current volume (see design).
- **Security:** session required (`401`), role allow-list (`403`), portfolio scope from the session and never from the request, identical `404` for a missing customer and one outside the portfolio, Zod validation of every input and response, and Problem Details errors without internal detail.
- **Observability:** the existing request log (method, URL, status, request ID) only. The module writes no log line. The URL logged by `pino-http` contains `q`, so the searched text, which can be a CNPJ or a customer name; the error response repeats the URL in `instance`; and a `500` logs the error object, which may contain the searched text (not tested). See design, known limit L1.
- **Known limits:** recorded in design as L1 (the request log contains the search text), L2 (receivables issued before 2026-10-01 are missing), L3 (the name search does not fold accents: "eletrica" does not find "Elétrica Suape ME") and L4 (a text made only of digits can match by name, code and CNPJ at once). All four are repeated in the pull request.
- **Documentation:** this OpenSpec change; at closing, `docs/changes/s2-02-customer-search.md` and an ADR only if the squad lead changes a decision that turns cross-cutting (see design).
