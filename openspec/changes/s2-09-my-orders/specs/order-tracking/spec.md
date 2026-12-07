## Purpose

Lets a seller or a manager follow the orders they created, with filters and pages, and see each order's items and status history with who made each change, without ever reaching an order created by someone else.

## ADDED Requirements

### Requirement: Order tracking access by role

`GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id` SHALL require a valid session. They SHALL be allowed to the roles `SELLER` and `MANAGER`, and SHALL answer `403` Problem Details to any other role, `FINANCE` and `ADMIN` included. Without a valid session they SHALL answer `401` Problem Details. No response other than `200` SHALL contain order data.

#### Scenario: Reject a request without a session

- **WHEN** the order list or an order detail is requested without a valid session
- **THEN** the response is `401` with Problem Details and no order data

#### Scenario: Reject roles that do not build orders

- **WHEN** a user with role `FINANCE`, and a user with role `ADMIN`, request the order list and the detail of an existing order
- **THEN** every response is `403` with Problem Details and no order data

#### Scenario: Allow sellers and managers

- **WHEN** a seller and a manager each request the order list
- **THEN** both responses are `200`

### Requirement: Orders are limited to the user who created them

An order SHALL belong to the session user when the user is its recorded creator. An order without a recorded creator SHALL belong to its assigned seller, and to no one when it has no assigned seller either. For a seller, an order SHALL also require that its customer is in the seller's current portfolio (RN-08): after a portfolio move, the former seller no longer sees the order, and the new portfolio seller does not see it here either, because they did not create it. A manager SHALL NOT be limited by the portfolio. The list SHALL contain only orders that belong to the session user, and the detail SHALL be returned only for such an order. The scope SHALL come from the session only. An order that does not belong to the session user SHALL produce the same response as an order that does not exist: status `404` and the same Problem Details type, title and detail.

#### Scenario: Seller sees only the orders they created

- **WHEN** seller A created two orders, seller B created one order for a customer of seller A's portfolio, and seller A requests the list
- **THEN** the list contains exactly seller A's two orders

#### Scenario: Order of another user looks missing

- **WHEN** seller A requests the detail of an order created by seller B, and the detail of a random UUID that belongs to no order
- **THEN** both responses are `404` with the same Problem Details type, title and detail, and neither contains order data

#### Scenario: Manager draft assigned to a portfolio seller stays the manager's

- **WHEN** a manager creates a draft for a customer of seller A's portfolio, so the draft is assigned to seller A
- **THEN** the draft appears in the manager's list and its detail is returned to the manager, it is absent from seller A's list, and seller A receives `404` for its detail

#### Scenario: Manager sees only the orders the manager created

- **WHEN** a seller and a manager each created an order, and the manager requests the list
- **THEN** the list contains only the manager's order

#### Scenario: Order saved before the creator was recorded

- **WHEN** an order without a recorded creator is assigned to seller A, and another order without a recorded creator has no assigned seller
- **THEN** the first order appears in seller A's list and its detail is returned to seller A, it is absent from every other user's list, and the unassigned order appears in no list and answers `404` to every user

#### Scenario: Recorded creator takes precedence over the assigned seller

- **WHEN** seller A created an order for a customer of seller A's portfolio, and the order is assigned to seller B
- **THEN** the order appears in seller A's list and not in seller B's list, and seller B receives `404` for its detail

#### Scenario: Portfolio move removes the order from the former seller

- **WHEN** seller A created an order for a customer that later moves to seller B's portfolio
- **THEN** the order is absent from seller A's list and seller A receives `404` for its detail, and it is absent from seller B's list and seller B receives `404` for its detail

#### Scenario: Portfolio move of an order saved before the creator was recorded

- **WHEN** an order without a recorded creator is assigned to seller A, and its customer moves to seller B's portfolio
- **THEN** the order is absent from seller A's list and seller A receives `404` for its detail

#### Scenario: Portfolio move keeps a manager's order

- **WHEN** a manager created an order for a customer of seller A's portfolio, and the customer moves to seller B's portfolio
- **THEN** the order still appears in the manager's list and its detail is returned to the manager

#### Scenario: Reject a parameter that tries to choose the scope

- **WHEN** a seller requests the list with an unknown query parameter such as `sellerId` or `createdById`
- **THEN** the response is `400` with Problem Details

### Requirement: Order list content and order

`GET /api/v1/orders/mine` SHALL return `{ orders, nextCursor }`. Each order SHALL carry its ID, status, creation date and time, customer (ID, customer code and name), total in cents and ERP order number. The total SHALL be the ERP total when the ERP accepted the order with a total, and the saved order total otherwise. The ERP order number SHALL be `null` until the ERP assigned one. The list SHALL include orders in every status, `DRAFT` included. Orders SHALL be ordered by creation date and time, newest first, and orders created at the same instant SHALL be ordered by descending order ID, so the order is the same on every request.

#### Scenario: List an order of each kind

- **WHEN** a seller has a draft, an order sent to the ERP with number 4321 and an order in `SEND_ERROR`
- **THEN** all three appear, each with its status, creation time, customer ID, code and name, and total, and only the sent order has `erpOrderNumber` 4321 while the other two have `null`

#### Scenario: Newest first

- **WHEN** a seller created orders on three different instants
- **THEN** the list returns them from the most recent creation to the oldest

#### Scenario: Same creation instant

- **WHEN** two orders of the seller have the same creation date and time
- **THEN** they are returned in descending order ID, on every request

#### Scenario: Accepted with a different ERP total

- **WHEN** the ERP accepted an order whose saved total was 10000 cents with a total of 10500 cents
- **THEN** the list shows 10500 cents as the order's total

#### Scenario: No orders

- **WHEN** a user who created no order requests the list
- **THEN** the response is `200` with an empty `orders` list and `nextCursor` `null`

### Requirement: Order list filters

The list SHALL accept an optional `customerId` (a UUID) and an optional `status` (one of `DRAFT`, `SENDING`, `SEND_ERROR`, `SENT_TO_ERP`, `CREDIT_BLOCKED`, `AWAITING_FINANCE`, `APPROVED` or `REJECTED`). Each filter SHALL narrow the user's own orders, and both together SHALL return only the orders that match both. A customer for which the user has no order SHALL produce an empty list, whether or not the customer exists or is in the user's portfolio. An invalid filter value SHALL be rejected with `400` Problem Details.

#### Scenario: Filter by customer

- **WHEN** a seller has orders for customers X and Y and filters by customer X
- **THEN** only the seller's orders for customer X are returned

#### Scenario: Filter by status

- **WHEN** a seller has a draft and a sent order and filters by status `SENT_TO_ERP`
- **THEN** only the sent order is returned

#### Scenario: Combine both filters

- **WHEN** a seller filters by customer X and status `DRAFT`
- **THEN** only the seller's drafts for customer X are returned

#### Scenario: Customer without own orders

- **WHEN** a seller filters by a customer for which only another seller created orders, and by a random UUID that belongs to no customer
- **THEN** both responses are `200` with an empty `orders` list

#### Scenario: Invalid filter

- **WHEN** a seller filters by a `customerId` that is not a UUID, or by a `status` that is not an order status
- **THEN** the response is `400` with Problem Details

### Requirement: Order list pages

The list SHALL return at most 20 orders per response. When more orders follow, `nextCursor` SHALL be an opaque string; otherwise it SHALL be `null`. A request with `cursor` set to a returned `nextCursor` and the same filters SHALL return the orders that follow the last order of the previous page in the list order, without repeating or skipping any order that existed when the first page was read, also when several orders share a creation instant and when the user creates a new order between the two requests. A cursor SHALL grant no access: the scope and filters SHALL be applied again on every request. A malformed cursor, one that does not hold a valid position, SHALL be rejected with `400` Problem Details. A position dated before year 0001 is not valid.

#### Scenario: Walk through several pages

- **WHEN** a seller has 45 orders and follows `nextCursor` until it is `null`
- **THEN** the pages hold 20, 20 and 5 orders, every order appears exactly once in list order, and only the last page has `nextCursor` `null`

#### Scenario: Exactly one full page

- **WHEN** a seller has exactly 20 orders
- **THEN** the first response holds the 20 orders and `nextCursor` is `null`

#### Scenario: Ties across a page boundary

- **WHEN** 25 orders of the seller share the same creation instant and the seller reads both pages
- **THEN** the two pages together contain each of the 25 orders exactly once

#### Scenario: New order between pages

- **WHEN** a seller reads the first page, creates a new order, and then reads the next page with the returned cursor
- **THEN** the next page continues after the last order of the first page, with no repeated order, and the new order is not in it

#### Scenario: Invalid cursor

- **WHEN** a seller sends a malformed `cursor`, such as random text or a position with an invalid date or ID, a date in year 0000 included
- **THEN** the response is `400` with Problem Details

#### Scenario: Cursor used by another user

- **WHEN** seller B sends a cursor received by seller A
- **THEN** the response contains only seller B's orders

### Requirement: Order detail content

`GET /api/v1/orders/mine/:id` SHALL return, for an order of the session user in any status, its ID, status, creation and last update date and time, customer (ID, customer code and name), total in cents as defined for the list, the saved order total, the ERP total or `null`, the ERP order number or `null`, its items and its status history. Each item SHALL carry its ID, product ID, product code, description, unit and whether the product is still active, quantity, unit price and subtotal in cents. Items SHALL be ordered by product code, then by item ID. An `id` that is not a UUID SHALL be rejected with `400` Problem Details. Reading the detail SHALL NOT change the order and SHALL NOT contact the ERP.

#### Scenario: Detail of a sent order

- **WHEN** a seller reads the detail of their order sent to the ERP with two items
- **THEN** the response is `200` with the order status, customer, totals, ERP order number and both items ordered by product code, each with quantity, unit price and subtotal

#### Scenario: Detail of a draft

- **WHEN** a seller reads the detail of their own draft
- **THEN** the response is `200` with status `DRAFT`, its saved items and `erpOrderNumber` `null`, and the draft remains unchanged

#### Scenario: Malformed ID

- **WHEN** a seller requests the detail with an `id` that is not a UUID
- **THEN** the response is `400` with Problem Details

### Requirement: Order status history with its actor

The detail SHALL include the order's status history in date order: by the time of each change, oldest first, and entries of the same instant in the order they were recorded. Each entry SHALL carry its date and time as an ISO 8601 timestamp with offset, the previous status (`null` on the initial entry), the next status, the reason code or `null`, and the user who made the change as an ID and display name (RN-12). The display name SHALL be the user's current name. An order with no recorded history SHALL return an empty history, and the rest of its detail SHALL be returned normally.

#### Scenario: History from creation to acceptance

- **WHEN** seller A creates a draft and starts a submission that fails with `SEND_ERROR`, and a manager recovers it to `SENT_TO_ERP`
- **THEN** the history lists, oldest first, the `DRAFT` creation by seller A with no previous status, `DRAFT` to `SENDING` and `SENDING` to `SEND_ERROR` by seller A, and `SEND_ERROR` to `SENT_TO_ERP` by the manager, each with its time, reason code and actor name

#### Scenario: Entries of the same instant

- **WHEN** two history entries of an order have the same date and time
- **THEN** they appear in the order they were recorded

#### Scenario: Draft without recorded history

- **WHEN** a seller reads the detail of their order saved before the status history existed
- **THEN** the response is `200` with an empty history and the order's items and totals

#### Scenario: Actor renamed after the change

- **WHEN** the user who made a change is renamed and the detail is read again
- **THEN** the entry shows the user's current name and the same user ID

### Requirement: Order tracking contract and coexistence with draft routes

The API description SHALL document both routes with their query and path parameters, response fields and the `200`, `400`, `401`, `403` and `404` responses, using the same schemas that validate requests and responses. `GET /api/v1/orders/mine` SHALL NOT be answered as a draft read, and the existing draft list (`GET /api/v1/orders?customerId=&status=DRAFT`) and draft read (`GET /api/v1/orders/:id`) SHALL keep their requests, responses and access rules.

#### Scenario: Publish the order tracking contract

- **WHEN** the API description is generated
- **THEN** it documents `GET /api/v1/orders/mine` with `customerId`, `status` and `cursor`, and `GET /api/v1/orders/mine/{id}`, with their response fields and the `200`, `400`, `401`, `403` and `404` responses where they apply

#### Scenario: The list path is not read as an order ID

- **WHEN** a seller requests `GET /api/v1/orders/mine`
- **THEN** the response is the seller's order list with `200`, not a `400` for an invalid order ID

#### Scenario: Draft list and draft read unchanged

- **WHEN** a seller lists the drafts of a customer of their portfolio with `GET /api/v1/orders?customerId=&status=DRAFT` and opens one with `GET /api/v1/orders/:id`, including a draft created by a manager
- **THEN** both responses are the same as before this change
