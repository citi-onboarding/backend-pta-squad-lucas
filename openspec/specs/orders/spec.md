# Orders Specification

## Purpose

Let sellers and managers build persistent order drafts using ERP catalog prices and available credit, with access and seller assignment determined by the user's role.

## Requirements

### Requirement: Seller access to order drafts

Order-building operations SHALL require a valid `SELLER` or `MANAGER` session. Seller access SHALL be scoped to the customers currently in the seller's portfolio: a seller SHALL be able to start, list, read and edit drafts of those customers, whatever seller is recorded on the draft, and SHALL NOT access drafts of any other customer. Managers SHALL be able to create, list, read and edit drafts for any customer and search the active product catalog. An absent or inaccessible customer or order SHALL produce the same 404 response.

#### Scenario: Reject requests without seller access

- **WHEN** an order-building operation is requested without a valid session or with a valid session of a role other than `SELLER` or `MANAGER`
- **THEN** it returns 401 or 403 respectively, with Problem Details

#### Scenario: Deny access outside the portfolio or to another seller's draft

- **WHEN** a seller starts or lists drafts for a customer outside their portfolio, or reads or edits a draft of such a customer
- **THEN** the operation returns 404 and leaves saved orders intact

#### Scenario: Seller continues a manager's draft

- **WHEN** a manager creates a draft for a customer in a seller's portfolio and that seller lists, reads and edits it
- **THEN** the draft appears in the seller's list, its detail is returned, and valid items are saved

#### Scenario: Portfolio move transfers draft access

- **WHEN** a customer with a saved draft moves from one seller's portfolio to another seller's portfolio
- **THEN** the new portfolio seller can list, read and edit the draft, and the previous seller receives 404 for it

#### Scenario: Manager builds a draft from the active catalog

- **WHEN** a manager searches the active product catalog and edits a draft, including a draft created by a seller
- **THEN** matching active products are returned, valid items are saved, and the draft retains its prior seller assignment

### Requirement: Independent drafts and retry-safe creation

`POST /api/v1/orders` SHALL accept a customer ID and an ID for the new draft. The creator comes from the session. A seller-created draft SHALL record the authenticated seller as the assigned seller. A manager-created draft SHALL record the customer's current portfolio seller as the assigned seller, and SHALL have no assigned seller only when the customer has no portfolio seller. The operation SHALL check current customer access before returning either a creation or a replay result. A new order SHALL require an active customer and SHALL be empty, with status `DRAFT` and total zero. Creating another draft for that customer SHALL require a different draft ID. An authorized repeat request with the same ID and customer by the same creator SHALL return the original ID, even if the customer is now inactive or the order has left `DRAFT`. A different creator reusing that ID SHALL receive a generic 409.

#### Scenario: Start two independent drafts

- **WHEN** an authorized seller or manager submits two different draft IDs for the same active customer
- **THEN** each creation returns 201 with its own ID, and both drafts can be reopened independently

#### Scenario: Retry the same creation

- **WHEN** the same creator sends the same draft ID and customer twice, including concurrently
- **THEN** one draft exists, its creation returns 201, and the repeat request returns 200 with that same ID

#### Scenario: Retry after the customer leaves the portfolio

- **WHEN** the original seller repeats a creation request after the customer leaves the seller's portfolio
- **THEN** the request returns the same generic 404 as an inaccessible customer and leaves the order intact

#### Scenario: Retry after the customer becomes inactive

- **WHEN** the original creator repeats a creation request after its customer becomes inactive while the creator retains access to the customer
- **THEN** the request returns 200 with the same order ID and leaves the order intact

#### Scenario: Retry after the order leaves draft status

- **WHEN** the original creator repeats a creation request for an order that has left `DRAFT` while retaining access to the customer
- **THEN** the request returns 200 with the same order ID and leaves the order intact, while a draft read or item replacement returns 409

#### Scenario: Reuse the ID with another customer

- **WHEN** a creation request reuses a draft ID already associated with another customer
- **THEN** it returns 409 and leaves the saved order intact

#### Scenario: Start for an inactive customer

- **WHEN** an authorized seller or manager attempts to create a draft for a customer whose status differs from `ACTIVE`
- **THEN** the operation returns 409 with the inactive-customer reason

#### Scenario: Manager draft goes to the portfolio seller

- **WHEN** a manager creates a draft for an active customer that has a portfolio seller
- **THEN** creation returns 201 and the new draft is stored and returned with that seller assigned

#### Scenario: Start without a seller assignment

- **WHEN** a manager creates a draft for an active customer without a portfolio seller
- **THEN** creation returns 201 and the new draft is stored and returned with no assigned seller

#### Scenario: Another manager reuses the draft ID

- **WHEN** a different manager submits the same draft ID and customer
- **THEN** the request returns a generic 409 and leaves the existing draft intact

### Requirement: List and reopen saved drafts

`GET /api/v1/orders?customerId=<id>&status=DRAFT` SHALL return the drafts the actor can access for that customer, most recently updated first. For a seller with the customer in their portfolio, and for a manager, the list SHALL include every draft of the customer, with or without an assigned seller. Each entry SHALL include the order ID, customer ID, status, total and last update. `GET /api/v1/orders/:id` SHALL return an authorized draft including its items, customer identity, price snapshots, subtotal, total and available credit. Draft detail and item replacement responses SHALL return `sellerId: null` when the order has no assigned seller. An authorized order outside `DRAFT` SHALL return 409.

#### Scenario: Choose and reopen one of two saved drafts

- **WHEN** a seller lists drafts for a customer in their portfolio and reads one of the returned IDs
- **THEN** the list contains the customer's drafts, and the selected draft contains its previously saved items

#### Scenario: Open an order that has left draft status

- **WHEN** an authorized seller or manager opens a draft ID whose order is already sending or sent
- **THEN** the draft operation returns 409 with the order-not-editable reason

#### Scenario: List and reopen drafts as a manager

- **WHEN** a manager lists drafts for a customer with a seller-assigned draft and an unassigned draft and opens each
- **THEN** both drafts appear in the list, and each detail returns its saved items and seller assignment

### Requirement: Active product search

`GET /api/v1/products?q=` SHALL let sellers and managers search active products by case-insensitive partial ERP code or description and return the product ID, code, description, unit and ERP list price in cents. A blank query SHALL return an empty list.

#### Scenario: Filter by code or description

- **WHEN** a seller or manager searches by code or description that matches both active and inactive products
- **THEN** the results include only active matches with their display and price fields

#### Scenario: Clear the search

- **WHEN** a seller or manager submits no search text
- **THEN** the API returns an empty list

### Requirement: Save draft items atomically

`PUT /api/v1/orders/:id/items` SHALL replace the editable draft's item set with the submitted product IDs and positive integer quantities. The set SHALL contain at most 50 distinct products, with one line per product. Products in the replacement SHALL be active and present in the catalog. An empty `items` array SHALL clear the draft. A failed save SHALL preserve the last saved items and total. A request to edit an authorized order outside `DRAFT` SHALL return 409.

#### Scenario: Update and remove items

- **WHEN** a valid replacement changes one quantity and omits an existing item
- **THEN** the saved draft includes the new quantity and the omitted item is removed

#### Scenario: Reject invalid items

- **WHEN** a replacement omits the items array or includes a zero, negative or fractional quantity, a duplicate product ID, more than 50 products, or a missing or inactive product
- **THEN** the operation returns 400 and the last saved draft is preserved

#### Scenario: Clear the last item

- **WHEN** the seller replaces the items with an empty array
- **THEN** the draft remains open with no items and a total of zero

#### Scenario: Reject edits after sending starts

- **WHEN** a replacement targets an authorized order whose status changed to `SENDING`
- **THEN** the operation returns 409 and the sending order's items and total are preserved

### Requirement: Server-calculated price, totals and available credit

A newly added product SHALL use its synchronized ERP list price. Changing the quantity of a product already saved in the draft SHALL preserve its saved unit price. The server SHALL multiply quantity by unit price and sum the subtotals in integer cents. Amounts outside the supported storage range SHALL return 400 without changing the draft. Draft reads and successful item saves SHALL include available credit based on synchronized, unpaid ERP receivables. The draft SHALL remain saveable when the total exceeds the available credit.

#### Scenario: Save quantities after a table price changes

- **WHEN** a saved 500-cent product is updated to quantity 3 after its catalog price changes to 600 cents, and a new 800-cent product is added with quantity 1
- **THEN** the response gives subtotals of 1500 and 800 cents and a total of 2300 cents

#### Scenario: Save a draft above the available credit

- **WHEN** the resulting draft total is 2300 cents and the available credit is 2000 cents
- **THEN** the save succeeds and returns both values with status `DRAFT`

#### Scenario: Reject a total outside the storage range

- **WHEN** the quantities and synchronized prices produce a total larger than the largest supported value
- **THEN** the save returns 400 and the last saved draft is preserved
