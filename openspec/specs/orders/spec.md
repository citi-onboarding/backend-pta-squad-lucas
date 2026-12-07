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

### Requirement: Synchronized credit decision on saved drafts

`GET /api/v1/orders/:id` and successful `PUT /api/v1/orders/:id/items` SHALL return `creditDecision` with the same saved draft's `totalCents` and `availableCreditCents`. The decision SHALL be the same for any authorized seller or manager, whatever seller is recorded on the draft, including drafts without one. The decision SHALL use the customer's synchronized status and available credit as defined by RN-01. A customer whose status differs from `ACTIVE` SHALL return `customer-not-active` with `customerStatus`, regardless of the monetary comparison. For an active customer, a total at or below the available credit SHALL return `allowed`. A higher total SHALL return `insufficient-credit` with `excessCents` equal to the difference. Actor authorization and editability SHALL be checked before returning the decision. Every successful check SHALL leave the order in `DRAFT`, including when it fails the credit rule.

#### Scenario: Active customer fits the limit

- **WHEN** an authorized seller or manager opens a draft for an active customer with a saved total of 900 cents and available credit of 1000 cents, then saves items that bring the total to exactly 1000 cents
- **THEN** both successful responses report `allowed` using their respective saved totals

#### Scenario: An above-limit draft can be saved and corrected

- **WHEN** an authorized seller or manager saves an active customer's draft with total 1200 cents and available credit of 1000 cents, reopens it, then adjusts the items to a total of 1000 cents
- **THEN** the first save and reopen return `insufficient-credit` with total 1200, available 1000 and excess 200 in cents, and the adjusted save returns `allowed` while the order remains `DRAFT` throughout

#### Scenario: Negative available credit remains visible

- **WHEN** the seller opens an active customer's draft with total zero and available credit of -100 cents
- **THEN** the response reports `insufficient-credit` with available credit of -100 cents and excess of 100 cents

#### Scenario: Customer status takes precedence on an existing draft

- **WHEN** the seller opens or saves an authorized draft after the customer changed from `ACTIVE` to `BLOCKED`, `INACTIVE`, or `PROSPECT`
- **THEN** the operation succeeds with `customer-not-active` and the synchronized status, including when the total also exceeds available credit

#### Scenario: Access and editability precede the credit decision

- **WHEN** a seller opens or saves a draft of a customer outside their current portfolio, or an authorized seller or manager opens or saves an order that has left `DRAFT`
- **THEN** the former requests return the generic 404 and the latter return 409 `order-not-editable`, each without returning credit information

#### Scenario: Manager sees the decision of any draft

- **WHEN** a manager opens and saves an unassigned draft for a customer without a portfolio seller, and opens a seller's draft above the limit
- **THEN** each response carries the decision for its saved total and keeps its seller assignment (`null` or the recorded seller)

#### Scenario: Portfolio seller sees the decision of any draft of the customer

- **WHEN** the current portfolio seller opens or saves a draft recorded for no seller or for another seller
- **THEN** each response carries the decision for its saved total

### Requirement: Current ERP credit decision for submission

The server-side credit check used by submission SHALL evaluate the total of the order snapshot supplied for submission using the current ERP customer record and, for an active customer, all pages of the customer's current receivables. It SHALL use the same eligibility rule and the same available credit calculation as the synchronized check. A non-active ERP status SHALL block before requesting receivables. The check SHALL withhold authorization and distinguish unavailable verification from a business block if the ERP data is unavailable, invalid or incomplete. The check SHALL leave order and synchronization state unchanged.

#### Scenario: ERP status changed after the draft was reviewed

- **WHEN** the synchronized status is `ACTIVE` but the current ERP status is blocked or inactive
- **THEN** the check returns a customer status block without requesting receivables or changing the order

#### Scenario: Current unpaid receivables or credit limit changed

- **WHEN** an order for 1000 cents passes the synchronized check and the ERP returns an active customer with a current credit limit of 1500 cents and 400 cents open, 200 cents overdue and 800 cents paid across multiple pages for that customer
- **THEN** the check reports insufficient credit with total 1000, available 900 and excess 100 in cents, and leaves the order unchanged

#### Scenario: Current credit is sufficient at the exact limit

- **WHEN** the current ERP customer is active and the order total equals the current available credit
- **THEN** the check reports that the credit rule passes and leaves the order unchanged

#### Scenario: ERP verification cannot complete

- **WHEN** the ERP customer record cannot be obtained or validated, or a required receivables page fails or cannot be validated, or the same title number arrives more than once
- **THEN** the check reports unavailable verification and does not authorize submission using synchronized or partial data

### Requirement: Check the credit of a draft on request

The system SHALL answer, for a saved draft and on request, whether its credit allows submission. The request SHALL choose the synchronized data (`cache`, the default) or the current ERP data (`erp`). The system SHALL apply the same status and available-credit rules to both. The answer SHALL be one of: allowed; customer not active, with the status; insufficient credit, with the order total, available credit and excess in cents; or unavailable. Access and draft editability SHALL be the same as for reading the draft and SHALL be verified before the ERP is contacted. A check SHALL NOT change the order or the synchronized data.

#### Scenario: Check with synchronized data by default

- **WHEN** an authorized actor checks a draft without naming a source, or names `cache`
- **THEN** the system SHALL decide from the synchronized data without contacting the ERP

#### Scenario: Insufficient credit

- **WHEN** the saved total exceeds the available credit of the chosen source
- **THEN** the answer SHALL carry the total, the available credit and the excess

#### Scenario: Current ERP data differs from the synchronized data

- **WHEN** an actor checks with `erp` after the customer's status or unpaid titles changed in the ERP and not yet in the synchronized data
- **THEN** the answer SHALL follow the current ERP data

#### Scenario: ERP verification cannot be completed

- **WHEN** an actor checks with `erp` and the customer or titles cannot be read completely and validly
- **THEN** the answer SHALL be unavailable and SHALL NOT be allowed, whatever the synchronized data says

#### Scenario: Check leaves state unchanged

- **WHEN** a check completes with any answer
- **THEN** the order, its items and status and the synchronized records SHALL remain unchanged

#### Scenario: Refuse an unauthorized or non-editable check

- **WHEN** the requester has no session, has another role, is a seller whose current portfolio does not include the customer, or the order is missing or no longer a draft
- **THEN** the system SHALL refuse as it refuses a draft read and SHALL NOT contact the ERP

#### Scenario: Manager checks any draft

- **WHEN** a manager checks a draft, with or without a recorded seller
- **THEN** the system SHALL answer as for the portfolio seller

#### Scenario: Reject an invalid request

- **WHEN** the order identifier is not valid or the source is neither `cache` nor `erp`
- **THEN** the system SHALL reject the request as invalid

#### Scenario: Describe the check in the API description

- **WHEN** the API description is generated
- **THEN** it SHALL describe the operation, its optional source, its access, its refusals and the four possible answers

### Requirement: Authorized order submission and status read

`POST /api/v1/orders/:id/send` and `GET /api/v1/orders/:id/send` SHALL require a valid seller or manager session. Sellers SHALL access only orders of customers currently in their portfolio. Managers SHALL access orders with or without seller assignment. On dispatch the order SHALL record the customer's current portfolio seller, or remain unassigned if a manager dispatches for a customer without one. The read SHALL return the current order status, ERP number when known, available recovery action, latest outcome and history. Draft reads and edits SHALL retain their existing eligibility rules.

#### Scenario: Access is verified before ERP communication

- **WHEN** an actor sends or reads without a session, with another role or as a seller for a customer outside their current portfolio
- **THEN** the API returns 401, 403 or the same generic 404 as a missing order respectively, without contacting the ERP or disclosing the order

#### Scenario: Portfolio assignment changes before submission

- **WHEN** a customer moves portfolios and the new portfolio seller dispatches a saved draft for that customer
- **THEN** the order records the new portfolio seller, and the previous seller cannot read or submit it

#### Scenario: Manager submits without seller assignment

- **WHEN** a manager dispatches an eligible draft for a customer without a portfolio seller
- **THEN** the order remains unassigned and the submission can succeed

#### Scenario: Read a submission after leaving the draft

- **WHEN** an authorized actor reads submission status for an order that has left `DRAFT`
- **THEN** the read returns 200 with the latest status and history, including the ERP number when known, without contacting the ERP

#### Scenario: Invalid input

- **WHEN** the order identifier or submission request is invalid
- **THEN** the API returns 400 and leaves the order intact

### Requirement: Validate reviewed items and current ERP credit before submission

The system SHALL submit the saved draft version reviewed by the actor. Draft detail and successful item saves SHALL include its revision. A draft MUST contain 1 to 50 items with quantities from 1 to 9999. Before dispatch, the system SHALL verify that each product exists and is active in the ERP, then compare current ERP line prices with the saved prices. A price change SHALL save the new prices and total, return to `DRAFT`, and require explicit confirmation tied to the reviewed draft version and its line prices. The comparison SHALL run again on confirmation. A current ERP credit check SHALL allow the reviewed total before the ERP is sent the order. An item, price, version or credit conflict SHALL return a distinct, structured reason and leave the order editable. An unavailable pre-dispatch check SHALL leave the order in `SEND_ERROR` with resubmission available.

#### Scenario: Reject draft items outside the ERP rules

- **WHEN** the approved version is empty, has a quantity above 9999, or contains a missing or inactive ERP product
- **THEN** the API returns a structured conflict for the corresponding reason, the draft stays editable, and no ERP order is posted

#### Scenario: Require confirmation when the total is unchanged

- **WHEN** ERP prices change on two lines whose changes offset each other
- **THEN** the API returns a price conflict showing old and new line prices and the new total, saves the new prices, and posts nothing until the new line prices are explicitly confirmed

#### Scenario: Keep price confirmation after a reload

- **WHEN** changed prices are pending confirmation and the actor reopens or attempts to send the same draft without accepting them
- **THEN** the change remains available for review, and there is no ERP POST

#### Scenario: Reject an obsolete review

- **WHEN** an item save wins the race with submission, or the ERP prices change again after the price review
- **THEN** the older confirmation authorizes no ERP POST and the actor receives the current draft or the new price changes to review

#### Scenario: Preserve items when the send claims the draft first

- **WHEN** a concurrent item save targets an order after it enters `SENDING`
- **THEN** the save returns 409 and the submission uses the previously saved items

#### Scenario: Block the submission on current ERP credit

- **WHEN** the ERP says the customer is inactive or the reviewed total exceeds the current available credit
- **THEN** the API returns the corresponding credit conflict, the order returns to `DRAFT` and no ERP order is posted

#### Scenario: Withhold dispatch when the ERP check is incomplete

- **WHEN** any required ERP product or credit check cannot complete with valid results
- **THEN** the API reports a retryable pre-dispatch failure and records `SEND_ERROR` without posting the order

### Requirement: Single ERP dispatch and recovery of order outcome

The portal SHALL prevent duplicate ERP orders for a portal order, including across concurrent requests and restarts. A dispatch SHALL use the immutable portal order ID as both `Idempotency-Key` and `referenciaPortal`. A verified acceptance SHALL persist `SENT_TO_ERP`, the ERP number and the ERP total as the authoritative amount. The reviewed snapshot SHALL remain available for comparison. A sending state SHALL become recoverable after 60 seconds.

A dispatch SHALL make up to 3 attempts in total with the same body and the same `Idempotency-Key`. It SHALL retry on a 429 or 503 answer, a network error or a timeout, waiting the shorter of the ERP's `Retry-After` (or a short backoff when absent) and 500 ms. It SHALL start an attempt only while the remaining submission budget allows a POST, SHALL NOT follow redirects, and SHALL NOT log bodies or keys.

The final POST outcome SHALL be classified as follows:

- A `201` with a valid body for this portal order is an acceptance.
- A `422` is a definitive refusal.
- A `400` or `401`, or a `429` or `503` on the last attempt, means the order was not created when no earlier attempt failed ambiguously.
- A network error or timeout on any attempt without a later `201` or `422`, a `409`, a success with an invalid or non-matching body, or any other status is uncertain. A `400` or `401` after a network error or timeout is uncertain.

An uncertain outcome SHALL leave the order in `SEND_ERROR` with `order-send-uncertain` and the dispatch marker kept. A not-created outcome SHALL leave the order in `SEND_ERROR` with `order-send-unavailable`, clear the dispatch marker and offer `retry-send`.

When an earlier POST may have reached the ERP (the dispatch marker is present, in `SEND_ERROR` or in a `SENDING` state whose lease expired), a retry SHALL consult the paginated team listing before any POST. A verified matching order resolves to `SENT_TO_ERP`, independent of listing order and immediate visibility. A complete listing that does not contain the order SHALL clear the marker and continue as a new send in the same request: the reviewed items, current prices and credit are checked again, and the POST uses the same key. If the remaining budget does not allow a POST, the order SHALL end in `SEND_ERROR` with `order-send-unavailable` and `retry-send`. A listing that is unavailable, incomplete, ambiguous or conflicting SHALL keep the attempt uncertain without any POST.

#### Scenario: Submit a confirmed draft at the credit limit

- **WHEN** a seller or manager submits valid reviewed items at the exact current credit limit and the ERP accepts
- **THEN** the ERP receives the expected customer, items and quantities, both the idempotency key and portal reference equal the portal order ID, and the API reports `SENT_TO_ERP`, the ERP number and the final ERP total

#### Scenario: Concurrent and repeated sends

- **WHEN** two submissions overlap or the same order is submitted again after acceptance
- **THEN** the ERP receives one accepted order, and the API reports progress or the same final ERP number

#### Scenario: Recover a pre-dispatch failure

- **WHEN** an authorized actor retries after a confirmed pre-dispatch failure, including a restart before the system could dispatch
- **THEN** the system verifies the reviewed items, current prices and credit before attempting the ERP POST

#### Scenario: Retry a transient ERP failure without duplicating

- **WHEN** the first POST receives a 503 and the second receives a 201
- **THEN** both POSTs carry the same body and the same `Idempotency-Key`, the API reports `SENT_TO_ERP` with the ERP number, and the ERP holds one order

#### Scenario: Retry after a network error

- **WHEN** a POST fails with a network error or timeout and the next attempt receives a 201
- **THEN** the second POST reuses the same key and body and the order is accepted once

#### Scenario: Bound the retry wait by the ERP hint and the cap

- **WHEN** the ERP answers 429 with a `Retry-After` larger than 500 ms
- **THEN** the portal waits at most 500 ms before the next attempt, and when the header is absent it waits a short backoff within the same cap

#### Scenario: Stop retrying when the budget runs out

- **WHEN** the remaining submission budget cannot cover another POST, or 3 attempts have been made
- **THEN** no further POST starts, and the outcome is classified from the attempts already made

#### Scenario: Send nothing when the budget is already spent

- **WHEN** the submission budget is exhausted before any POST attempt starts
- **THEN** no request leaves, the order is in `SEND_ERROR` with `order-send-unavailable`, the dispatch marker is cleared and the next action is `retry-send`

#### Scenario: Never follow a redirect

- **WHEN** the ERP answers a POST with a redirect
- **THEN** the portal does not request the target, and the attempt is uncertain

#### Scenario: Persistent unavailability before any ambiguous failure

- **WHEN** all attempts receive 503 or 429 answers and none failed with a network error or timeout
- **THEN** the order is in `SEND_ERROR` with `order-send-unavailable`, the dispatch marker is cleared and the next action is `retry-send`

#### Scenario: Persistent failure after an ambiguous attempt

- **WHEN** any attempt fails with a network error or timeout and no later attempt receives a definitive answer
- **THEN** the order is in `SEND_ERROR` with `order-send-uncertain`, the marker is kept and the next action is `reconcile`

#### Scenario: Treat an invalid key or credential as not created

- **WHEN** the ERP answers 400 for a missing key or 401 for an invalid API key
- **THEN** the order is in `SEND_ERROR` with `order-send-unavailable`, the marker is cleared and the next action is `retry-send`

#### Scenario: Keep an ambiguous attempt uncertain after an invalid key or credential

- **WHEN** a POST fails with a network error or timeout and the next attempt receives a 400 or 401
- **THEN** the order is in `SEND_ERROR` with `order-send-uncertain`, the marker is kept, the next action is `reconcile` and the next send consults the ERP listing before any POST

#### Scenario: Treat a key conflict as uncertain

- **WHEN** the ERP answers 409 because the key was used with other content
- **THEN** the order is in `SEND_ERROR` with `order-send-uncertain`, the marker is kept and the next action is `reconcile`

#### Scenario: Treat an undocumented refusal as uncertain

- **WHEN** the ERP returns a status that is not documented for the POST, a redirect, or a success whose body is invalid or does not match this order (a `422` is a definitive refusal and is excluded)
- **THEN** the order is in `SEND_ERROR` with `order-send-uncertain` and the next action is `reconcile`

#### Scenario: An undocumented success status with a valid order body

- **WHEN** the ERP POST answers 202 with an otherwise valid body matching the submitted order
- **THEN** the portal leaves the order in `SEND_ERROR` with `order-send-uncertain`, keeps the dispatch marker and offers `reconcile`

#### Scenario: Recover an acceptance whose response was lost

- **WHEN** the ERP accepted the order, the portal lost the response, and recovery finds a matching ERP order
- **THEN** the portal finds the matching reference across pages without assuming a sort order, records the matching ERP number and `SENT_TO_ERP`, and issues no further POST

#### Scenario: Leave an unresolved attempt safe to consult again

- **WHEN** a potentially dispatched order cannot be verified because listing is unavailable, incomplete, ambiguous or has conflicting matches
- **THEN** the order remains in `SEND_ERROR`, the marker is preserved, recovery is offered and no POST is issued

#### Scenario: Resend after a complete consultation without the order

- **WHEN** an uncertain order is retried and the complete team listing does not contain it
- **THEN** the portal clears the marker, checks items, prices and credit again, and POSTs once with the same `Idempotency-Key`, and an acceptance ends in `SENT_TO_ERP`

#### Scenario: Price change found while resending after an empty consultation

- **WHEN** the consultation is complete without the order and the current ERP prices differ from the saved ones
- **THEN** the order returns to `DRAFT` with the price review, as in a new submission, and no POST is issued

#### Scenario: No budget to resend after an empty consultation

- **WHEN** the consultation is complete without the order but the remaining budget does not allow a POST
- **THEN** the order is in `SEND_ERROR` with `order-send-unavailable`, the marker is cleared and the next action is `retry-send`

#### Scenario: Recover a stale sending state

- **WHEN** a process stops while sending and at least 60 seconds have passed since the last claim
- **THEN** the status read offers recovery, and overlapping recovery requests cannot dispatch or finalize twice

#### Scenario: Preserve reviewed prices on a different ERP total

- **WHEN** a valid ERP acceptance reports a total or line price different from the actor's review
- **THEN** the order is recorded as sent with the authoritative ERP total, the reviewed total and line prices are preserved for comparison, and the acceptance history records the reviewed amount, ERP amount and their difference even when line differences offset each other

#### Scenario: Publish the order submission contract

- **WHEN** the API description is generated
- **THEN** it describes authenticated submission and status reads, revision and confirmation inputs, accepted and retryable states, the typed conflict responses, and the `order-erp-refused` outcome with its `reasons`

### Requirement: Translated ERP refusal returns the order to draft

When the ERP refuses a submission with a `422`, the system SHALL return the order to `DRAFT`, clear the dispatch marker, record the outcome `order-erp-refused` and respond 409 with Problem Details type `urn:distrilux:problem:order-erp-refused`. The outcome SHALL carry `reasons`, a list without duplicates of `{ code, productId }` where `code` is `customer`, `product`, `quantity`, `items` or `other` and `productId` is a UUID or null. The reasons SHALL be derived only from the `campo` of the ERP error entries and SHALL NOT include the ERP `mensagem`, which is neither stored nor returned.

The field mapping SHALL be: `cliente` to `customer`; `itens[N].produto` or `itens.N.produto` to `product` with the product ID of the N-th submitted item; the same forms ending in `quantidade` to `quantity` with that product ID; `itens`, or an index that does not exist in the submitted items, to `items` with a null product ID; any other field to `other` with a null product ID. A refusal without usable error entries, or with an unreadable body, SHALL yield a single `{ code: "other", productId: null }`. The status read SHALL keep returning the outcome until the draft is edited or sent again. The next send of the order SHALL repeat the item, price and credit checks.

#### Scenario: Refusal naming a product

- **WHEN** the ERP answers 422 with an error whose field is `itens[1].produto`
- **THEN** the order is `DRAFT`, the API returns 409 `order-erp-refused` with `reasons` of `{ code: "product", productId: <second item's product> }`, and the history records `order-erp-refused`

#### Scenario: Refusal naming the customer

- **WHEN** the ERP answers 422 with an error whose field is `cliente`
- **THEN** the reasons are `[{ code: "customer", productId: null }]`

#### Scenario: Dotted index and quantity

- **WHEN** the ERP answers 422 with the fields `itens.0.quantidade` and `itens.0.quantidade` again
- **THEN** the reasons contain one `{ code: "quantity", productId: <first item's product> }`

#### Scenario: Unknown field or missing index

- **WHEN** the ERP answers 422 with fields `itens`, `itens[9].produto` and `observacao`
- **THEN** the reasons are `{ code: "items", productId: null }` once and `{ code: "other", productId: null }`

#### Scenario: Refusal without usable details

- **WHEN** the ERP answers 422 without `erros`, with an unreadable body or with a body that fails validation
- **THEN** the reasons are `[{ code: "other", productId: null }]`

#### Scenario: Keep the ERP message out

- **WHEN** the ERP refusal includes `mensagem` text
- **THEN** the text appears in no response, history entry, stored outcome or log

#### Scenario: Resend after adjusting the refused draft

- **WHEN** the actor edits the refused draft and submits it again
- **THEN** the system repeats item, price and credit checks, and dispatches again with the same `Idempotency-Key`

#### Scenario: Read the refusal after a reload

- **WHEN** an authorized actor reads the status of a refused draft before editing it
- **THEN** the read returns `DRAFT`, `nextAction` `none` and the `order-erp-refused` outcome with the same `reasons`, without contacting the ERP

### Requirement: Per-user limit on order submission requests

The portal SHALL accept at most 10 order submission requests per authenticated user per minute, across all orders. A request over the limit SHALL return 429 with the `order-send-rate-limited` problem and a `Retry-After` header, SHALL NOT contact the ERP and SHALL leave the order and its history unchanged. Status reads SHALL NOT count toward the limit. The limit of one user SHALL NOT affect another user.

#### Scenario: Refuse a submission over the limit

- **WHEN** an authorized seller makes 10 submission requests within one minute and then an eleventh
- **THEN** the eleventh returns 429 with the `order-send-rate-limited` problem and a `Retry-After` header, the ERP receives no request for it, and the order status and history are the same as before it

#### Scenario: Keep other users and status reads unaffected

- **WHEN** one seller has reached the submission limit
- **THEN** that seller can still read the submission status, and another seller can submit an order of their own portfolio

#### Scenario: Publish the rate-limited response

- **WHEN** the OpenAPI document is generated
- **THEN** the submission operation documents the 429 problem response
