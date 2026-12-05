## ADDED Requirements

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

The portal SHALL prevent duplicate ERP orders for a portal order, including across concurrent requests and restarts. A dispatch SHALL use the immutable portal order ID as both `Idempotency-Key` and `referenciaPortal`. A verified acceptance SHALL persist `SENT_TO_ERP`, the ERP number and the ERP total as the authoritative amount. The reviewed snapshot SHALL remain available for comparison. A sending state SHALL become recoverable after 60 seconds. A retry SHALL repeat preflight when no POST was possible. If an earlier POST may have reached the ERP, including a `422` whose side effects are unspecified, a retry SHALL consult the paginated team listing without issuing another POST. Only a verified matching order can resolve an uncertain attempt to `SENT_TO_ERP`. Matching SHALL work independent of listing order and immediate visibility.

#### Scenario: Submit a confirmed draft at the credit limit

- **WHEN** a seller or manager submits valid reviewed items at the exact current credit limit and the ERP accepts
- **THEN** the ERP receives the expected customer, items and quantities, both the idempotency key and portal reference equal the portal order ID, and the API reports `SENT_TO_ERP`, the ERP number and the final ERP total

#### Scenario: Concurrent and repeated sends

- **WHEN** two submissions overlap or the same order is submitted again after acceptance
- **THEN** the ERP receives one POST, and the API reports progress or the same final ERP number

#### Scenario: Recover a pre-dispatch failure

- **WHEN** an authorized actor retries after a confirmed pre-dispatch failure, including a restart before the system could dispatch
- **THEN** the system verifies the reviewed items, current prices and credit before attempting the ERP POST

#### Scenario: Recover an acceptance whose response was lost

- **WHEN** the ERP accepted the order, the portal lost the response, and recovery finds a matching ERP order
- **THEN** the portal finds the matching reference across pages without assuming a sort order, records the matching ERP number and `SENT_TO_ERP`, and issues no further POST

#### Scenario: Leave an unresolved attempt safe to consult again

- **WHEN** a potentially dispatched order cannot be verified because listing is unavailable, incomplete, has no match, or yields conflicting matches
- **THEN** the order remains in `SEND_ERROR`, the key is preserved, and recovery is offered without issuing another POST

#### Scenario: Treat an undocumented refusal as uncertain

- **WHEN** the ERP returns `422`, another outcome that does not prove absence, or a malformed success response
- **THEN** the portal records an uncertain outcome and recovers by ERP lookup using the same identity

#### Scenario: Recover a stale sending state

- **WHEN** a process stops while sending and at least 60 seconds have passed since the last claim
- **THEN** the status read offers recovery, and overlapping recovery requests cannot dispatch or finalize twice

#### Scenario: Preserve reviewed prices on a different ERP total

- **WHEN** a valid ERP acceptance reports a total or line price different from the actor's review
- **THEN** the order is recorded as sent with the authoritative ERP total, the reviewed total and line prices are preserved for comparison, and the acceptance history records the reviewed amount, ERP amount and their difference even when line differences offset each other

#### Scenario: Publish the order submission contract

- **WHEN** the API description is generated
- **THEN** it describes authenticated submission and status reads, revision and confirmation inputs, accepted and retryable states, and the typed conflict responses
