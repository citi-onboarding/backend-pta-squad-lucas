## ADDED Requirements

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
