## Why

A seller or the commercial manager needs one place to follow the orders they created: which ones are still drafts, which were sent and with which ERP number, and what happened to each one and who did it (F09, RN-12). Today the API only lists the drafts of one customer (`GET /api/v1/orders?customerId=&status=DRAFT`) and exposes the status history only through the submission status read, which follows the customer portfolio, not authorship. S2-06 now records a status history for every order, so the data for this screen exists.

## What Changes

- Add `GET /api/v1/orders/mine`: the orders the session user created, newest first, with customer, creation date, total, status and ERP order number. Optional filters by customer and by status. Results come in pages of 20 with an opaque cursor.
- Add `GET /api/v1/orders/mine/:id`: one of those orders with its items and its status history in date order, each history entry with date and time, the previous and next status, a reason code and the display name of the user who made the change.
- Scope both routes to the session user (RN-08): an order is the user's when the user created it, or, for an order saved before the creator was recorded, when the user is its assigned seller. An order that is not the user's answers exactly like a missing one (`404`).
- Allow both routes to `SELLER` and `MANAGER` only; `FINANCE` and `ADMIN` receive `403`, and a request without a session `401`.
- Register the request and response schemas in OpenAPI and regenerate `openapi.json`.

No existing route changes. In particular `GET /api/v1/orders?customerId=&status=DRAFT`, used by the web drafts screen, keeps its contract and its portfolio-based access.

### In scope

- The two read-only routes, their Zod validation of query, params and responses, the role allow-list, the authorship scope, ordering, filters, pagination and the OpenAPI contract.
- Integration tests through the whole app with real sessions and PostgreSQL, and an OpenAPI test.

### Out of scope (non-goals)

- Any change to the draft list, draft read, item save, credit check or submission routes, or to their portfolio-based access (ADR-0009, ADR-0010).
- Editing, sending, cancelling or reassigning orders from this screen.
- Orders created by other users, including a manager's view of every order of the team.
- Free-text search by customer name, date range filters and several statuses in one filter.
- Calling the ERP: both routes read the stored order state only.
- Any data migration; the only schema change is an additive index on `orders.created_by_id` (see design D8).
- Historical orders loaded from spreadsheets (`historical_order_items`).
- The web screens (tracked in `web-pta-squad-lucas`).

## Capabilities

### New Capabilities

- `order-tracking`: Following the orders a user created, with filters, pagination, the order items and the status history with who made each change, limited to the user's own orders.

### Modified Capabilities

None. `orders` (drafts and submission) and `order-state-storage` (status history) are consumed as they are.

## Impact

- **Business:** sellers and managers follow their own orders and see when each change happened and who made it, without opening the draft editor. A seller never receives an order created by someone else (RN-08).
- **API:** two new `GET` routes under `/api/v1/orders/mine`; `openapi.json` changes additively. The literal segment `mine` is never a UUID, so the existing `GET /api/v1/orders/{id}` contract is unchanged (design D1).
- **Database / migrations:** none. Reads `orders`, `order_items`, `products`, `customers`, `order_status_history` and `users`.
- **Security:** session required (`401`), role allow-list (`403`), scope taken from the session only and never from the request (unknown query parameters answer `400`), identical `404` for a missing order and an order that is not the user's, Zod validation of every input and response, Problem Details errors without internal detail. History entries expose the ID and display name of the acting user, and never an e-mail address or role (design D6, A5).
- **Observability:** the existing request log only (method, URL, status, request ID). The URL holds customer and order UUIDs and an opaque cursor, not personal data. The new code writes no log line.
- **Documentation:** this OpenSpec change; at closing, `docs/changes/s2-09-my-orders.md` and no ADR for now (design D9).
