# Capability: orders-tracking

## ADDED Requirements

### Requirement: Role-based read scope for order tracking (RN-08)

The system MUST scope `GET /api/v1/orders/mine` and `GET /api/v1/orders/mine/:id` by the authenticated user's role on the server.

#### Scenario: Seller sees all orders assigned to their portfolio, including manager-created orders

- **WHEN** an authenticated `SELLER` requests `GET /api/v1/orders/mine`
- **THEN** the response status MUST be `200`
- **AND** the returned orders MUST include every order whose assigned seller (`sellerId`) is that seller, including orders created by a `MANAGER` for a customer in that seller's portfolio
- **AND** MUST NOT include orders assigned to any other seller or unassigned orders.

#### Scenario: Seller cannot open an order outside their portfolio

- **WHEN** an authenticated `SELLER` requests `GET /api/v1/orders/mine/:id` for an order whose assigned seller is another seller
- **THEN** the response status MUST be `404`
- **AND** the response body MUST be an RFC 9457 Problem Details payload.

#### Scenario: Manager and finance see orders from all sellers

- **WHEN** an authenticated `MANAGER` or `FINANCE` user requests `GET /api/v1/orders/mine` or `GET /api/v1/orders/mine/:id`
- **THEN** the response status MUST be `200`
- **AND** orders from all sellers (including unassigned orders) MUST be accessible
- **AND** each order summary and detail MUST include the assigned `seller` (`{ id, name }` or `null`).

#### Scenario: Finance remains strictly read-only on order routes

- **WHEN** an authenticated `FINANCE` user sends a draft-creation, draft-read, item-edit, credit-check, or send request (`POST /api/v1/orders`, `GET /api/v1/orders`, `GET /api/v1/orders/:id`, `PUT /api/v1/orders/:id/items`, `POST /api/v1/orders/:id/send`, `GET /api/v1/orders/:id/send`, or `GET /api/v1/orders/:id/credit-check`)
- **THEN** the response status MUST be `403`
- **AND** the response body MUST be an RFC 9457 Problem Details payload.

#### Scenario: Admin and unauthenticated requests are rejected

- **WHEN** an unauthenticated client requests `GET /api/v1/orders/mine`
- **THEN** the response status MUST be `401`
- **WHEN** an authenticated `ADMIN` requests `GET /api/v1/orders/mine`
- **THEN** the response status MUST be `403`.

### Requirement: Seller filter on tracked orders list

`GET /api/v1/orders/mine` MUST accept an optional `sellerId` (UUID) query parameter that combines with `customerId`, `status`, and `cursor` without ever expanding a seller's portfolio scope.

#### Scenario: Manager or finance filters orders by seller

- **WHEN** an authenticated `MANAGER` or `FINANCE` user sends `GET /api/v1/orders/mine?sellerId=<seller-uuid>`
- **THEN** the response status MUST be `200`
- **AND** only orders whose assigned seller matches `<seller-uuid>` MUST be returned.

#### Scenario: Seller cannot use sellerId to inspect another seller's orders

- **WHEN** an authenticated `SELLER` sends `GET /api/v1/orders/mine?sellerId=<other-seller-uuid>`
- **THEN** the response status MUST be `200`
- **AND** the returned `orders` array MUST be empty.

#### Scenario: Invalid sellerId is rejected

- **WHEN** a client sends `GET /api/v1/orders/mine?sellerId=not-a-uuid`
- **THEN** the response status MUST be `400`
- **AND** the response body MUST be an RFC 9457 Problem Details payload.
