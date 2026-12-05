## Purpose

Shows one customer's commercial and credit situation on a card, within the caller's portfolio, so the user knows whether the customer can receive a new order and what it owes.

## ADDED Requirements

### Requirement: Card access by role

`GET /api/v1/customers/:id` SHALL require a valid session. It SHALL be allowed to the roles `SELLER`, `MANAGER` and `FINANCE`, and SHALL answer `403` Problem Details to any other role, `ADMIN` included. Without a valid session it SHALL answer `401` Problem Details. An `id` that is not a UUID SHALL be rejected with `400` Problem Details for every allowed role.

#### Scenario: Reject a request without a session

- **WHEN** a customer card is requested without a valid session
- **THEN** the response is `401` with Problem Details and no customer data

#### Scenario: Reject a role that does not read cards

- **WHEN** a user with role `ADMIN` requests the card of an existing customer
- **THEN** the response is `403` with Problem Details and no customer data

#### Scenario: Reject a malformed ID

- **WHEN** an allowed user requests the card with an `id` that is not a UUID
- **THEN** the response is `400` with Problem Details

### Requirement: Card is limited to the caller's portfolio

A `SELLER` SHALL read only the cards of customers whose portfolio seller is that user. `MANAGER` and `FINANCE` SHALL read the card of any customer, including customers without a portfolio seller. The scope SHALL come from the session only. A customer outside the caller's scope SHALL produce the same response as a customer that does not exist: status `404` and the same Problem Details type, title and detail.

#### Scenario: Seller reads a customer of their portfolio

- **WHEN** a seller requests the card of a customer linked to them
- **THEN** the response is `200` with the card

#### Scenario: Customer of another seller looks missing

- **WHEN** seller A requests the card of a customer linked to seller B, and also requests a card with a random UUID that belongs to no customer
- **THEN** both responses are `404` with the same Problem Details type, title and detail, and neither contains customer data

#### Scenario: Customer without a seller looks missing to a seller

- **WHEN** a seller requests the card of a customer that has no portfolio seller
- **THEN** the response is `404` with the same Problem Details as a missing customer

#### Scenario: Manager and finance read any card

- **WHEN** a manager or a finance user requests the card of a customer of seller A, and of a customer without a portfolio seller
- **THEN** both responses are `200` with the card

#### Scenario: Portfolio move changes access

- **WHEN** a customer moves from seller A's portfolio to seller B's portfolio
- **THEN** seller B receives `200` for its card and seller A receives `404`

### Requirement: Card identity and seller

The card SHALL carry the customer ID, customer code, name, CNPJ (14 digits), city, state, segment and status (`ACTIVE`, `BLOCKED`, `INACTIVE` or `PROSPECT`). It SHALL carry the portfolio seller as ID and name, or `null` when the customer has none, and the ERP seller name exactly as stored, or `null` when none is stored.

#### Scenario: Customer with a portfolio seller

- **WHEN** a manager reads the card of a customer linked to the seller "Patrícia Lins"
- **THEN** the card carries the customer's code, name, CNPJ, city, state, segment and status, `seller` carries that seller's ID and name, and the ERP seller name is "Patrícia Lins"

#### Scenario: Customer whose ERP seller has no account

- **WHEN** a manager reads the card of a customer whose ERP seller name matches no seller account
- **THEN** `seller` is `null` and the ERP seller name is returned exactly as stored

### Requirement: Credit and receivable amounts

All amounts SHALL be integer cents (RN-13). The card SHALL carry the credit limit. A receivable SHALL count as unpaid when its status is not `PAID`; paid receivables SHALL NOT appear on the card nor count in any amount. The current day SHALL be the calendar day in `America/Recife`, and a receivable's due day SHALL be its stored calendar day. An unpaid receivable SHALL be overdue when its due day is before the current day, and open when its due day is the current day or later. The card SHALL carry the open amount (sum of open receivables), the overdue amount (sum of overdue receivables) and the available credit as defined by the `available-credit` capability, so that the credit limit minus the open amount minus the overdue amount equals the available credit. The available credit SHALL NOT be limited to zero.

#### Scenario: Open and overdue amounts are shown apart

- **WHEN** on 2026-12-04 in Recife a customer with a credit limit of 1000000 cents has one `OPEN` receivable of 300000 cents due 2026-12-20, one `OVERDUE` receivable of 200000 cents due 2026-11-30 and one `PAID` receivable of 500000 cents
- **THEN** the card shows a credit limit of 1000000, an open amount of 300000, an overdue amount of 200000 and an available credit of 500000 cents

#### Scenario: Due date decides, not the stored status

- **WHEN** on 2026-12-04 in Recife an unpaid receivable still has status `OPEN` but is due 2026-12-01, and another has status `OVERDUE` but is due 2026-12-10
- **THEN** the first counts in the overdue amount and the second in the open amount
- **AND** the available credit is the credit limit minus both amounts, however the split falls

#### Scenario: Due today is open

- **WHEN** on 2026-12-04 in Recife an unpaid receivable is due 2026-12-04
- **THEN** it counts in the open amount and is not in the overdue list

#### Scenario: Recife day, not the server day

- **WHEN** the clock reads 2026-12-05T01:30:00Z (22:30 on 2026-12-04 in Recife) and an unpaid receivable is due 2026-12-04
- **THEN** it counts in the open amount, whatever the server time zone

#### Scenario: Negative available credit

- **WHEN** a customer has a credit limit of 100000 cents and unpaid receivables of 130000 cents
- **THEN** the available credit is -30000 cents

#### Scenario: Customer without receivables

- **WHEN** a customer with a credit limit of 1000000 cents has no receivables
- **THEN** the open and overdue amounts are 0, the available credit is 1000000 cents and the overdue list is empty

### Requirement: Overdue receivable list

The card SHALL list every overdue receivable with its receivable number, installment, amount in cents, due date as `YYYY-MM-DD` and days overdue, the number of calendar days from the due day to the current day (at least 1). The list SHALL be ordered by days overdue, largest first, then by receivable number. Open and paid receivables SHALL NOT appear in this list.

#### Scenario: List overdue receivables

- **WHEN** on 2026-12-04 in Recife a customer has unpaid receivables due 2026-11-30 (number 101), 2026-11-04 (number 102) and 2026-12-20 (number 103)
- **THEN** the overdue list holds number 102 with 30 days overdue, then number 101 with 4 days overdue, each with its installment, amount and due date, and number 103 is not listed

### Requirement: New order availability

The card SHALL tell whether the caller can start a new order for the customer, and the reason when not (RN-02):

- for a `FINANCE` user, the action SHALL be unavailable with reason `role-cannot-order`, whatever the customer status;
- for a `SELLER` or `MANAGER`, the action SHALL be unavailable with reason `customer-not-active` when the customer status is not `ACTIVE`, and available with no reason otherwise.

Credit and overdue amounts SHALL NOT make the action unavailable; credit is checked when the order is sent.

#### Scenario: Active customer for a seller or manager

- **WHEN** a seller or a manager reads the card of an `ACTIVE` customer, including one whose available credit is negative
- **THEN** the new order action is available and has no reason

#### Scenario: Customer that is not active

- **WHEN** a seller or a manager reads the card of a customer whose status is `BLOCKED`, `INACTIVE` or `PROSPECT`
- **THEN** the card carries that status, and the new order action is unavailable with reason `customer-not-active`

#### Scenario: Finance never starts orders

- **WHEN** a finance user reads the card of an `ACTIVE` customer
- **THEN** the new order action is unavailable with reason `role-cannot-order`

### Requirement: Reserved risk field

The card SHALL carry a `risk` field. In this change it SHALL always be `null`; the churn risk band and its main reason are defined by a later change.

#### Scenario: Risk is empty

- **WHEN** any allowed user reads a card
- **THEN** the card has a `risk` field whose value is `null`
