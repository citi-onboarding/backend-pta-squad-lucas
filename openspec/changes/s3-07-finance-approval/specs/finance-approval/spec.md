## Purpose

Lets a seller forward an order blocked for insufficient credit to finance, and lets finance approve it for submission to the ERP or reject it with a reason, with every decision recorded and visible to the seller (F08, RN-03, RN-12).

## ADDED Requirements

### Requirement: Forward a credit-blocked draft to finance

The system SHALL let a `SELLER` who owns the customer of a draft, or a `MANAGER`, forward that draft to finance when its total exceeds the available credit. When the last submission of the unchanged draft was refused for insufficient credit, that refusal SHALL decide. Otherwise the system SHALL check the current ERP credit for the draft total, and only an `insufficient-credit` answer allows the forward; the system SHALL store that credit decision as the block of the order, so that finance sees the same amounts. The request MUST carry the reviewed draft revision and a justification with 1 to 500 characters after trimming. The system SHALL store the trimmed justification, move the order from `DRAFT` to `AWAITING_FINANCE`, and record the transition with the current date, time and user and the reason `finance-forwarded`. A block for a customer that is not active MUST NOT be forwardable (RN-02). The draft MUST pass the same item checks as a submission (at least one item, at most 50 items, every quantity within the submission range); otherwise the forward is not allowed. When the ERP prices of the draft changed and the new prices wait for the seller's confirmation, the request MUST carry that price confirmation; a forward with it SHALL count as the seller's confirmation of the new prices, so the approved order is submitted only with confirmed prices (RN-05). The forward SHALL be decided on the order as it is when it moves: a block that a concurrent submission replaced MUST NOT be forwarded. Another seller's order SHALL answer like a missing order.

#### Scenario: Seller forwards an order blocked for insufficient credit

- **WHEN** the seller of the customer sends the current draft revision and the justification "Customer pays on Friday" for a draft whose submission was refused with `order-credit-blocked` and `insufficient-credit`
- **THEN** the system answers `200` with the order status `AWAITING_FINANCE` and the trimmed justification
- **AND** the order history gains one entry from `DRAFT` to `AWAITING_FINANCE` with that seller, the current time and the reason `finance-forwarded`

#### Scenario: Manager forwards a seller's blocked order

- **WHEN** a `MANAGER` forwards a blocked draft of any portfolio with a justification
- **THEN** the order moves to `AWAITING_FINANCE` and the history records the manager

#### Scenario: Draft above the limit that was never sent

- **WHEN** the owner forwards a draft without a credit refusal and the current ERP credit answers `insufficient-credit`
- **THEN** the system answers `200`, the order moves to `AWAITING_FINANCE`, and the queue shows the total, available credit and excess of that check

#### Scenario: Draft within the limit or not a draft

- **WHEN** the owner forwards a draft without a credit refusal and the current ERP credit allows it, or an order in any status other than `DRAFT`
- **THEN** the system answers `409` with the problem type `order-not-forwardable` and changes nothing

#### Scenario: Current credit cannot be checked

- **WHEN** the owner forwards a draft without a credit refusal and the ERP credit check cannot complete
- **THEN** the system answers `503` with the problem type `order-credit-unavailable` and changes nothing

#### Scenario: Block for an inactive customer

- **WHEN** the owner forwards a draft whose submission was refused with `customer-not-active`, or whose current ERP credit answers `customer-not-active`
- **THEN** the system answers `409` with `order-not-forwardable` and changes nothing

#### Scenario: New prices waiting for confirmation

- **WHEN** the owner forwards a draft whose new ERP prices wait for confirmation, without the price confirmation or with a different one
- **THEN** the system answers `409` with the problem type `order-price-changed` and changes nothing

#### Scenario: Forward confirms the new prices

- **WHEN** the owner forwards that draft with its price confirmation and finance approves it
- **THEN** the order moves to `AWAITING_FINANCE`, the prices no longer wait for confirmation, and the ERP receives the order once with the confirmed prices

#### Scenario: Draft that fails the item checks

- **WHEN** the owner forwards a draft without items, or with a quantity outside the submission range
- **THEN** the system answers `409` with `order-not-forwardable` and changes nothing

#### Scenario: Draft changed after the block

- **WHEN** the owner forwards with a revision that differs from the current draft
- **THEN** the system answers `409` with `order-draft-changed` and changes nothing

#### Scenario: Missing or blank justification

- **WHEN** the justification is missing, blank after trimming, or longer than 500 characters
- **THEN** the system answers `400` and changes nothing

#### Scenario: Another seller's order or finance user

- **WHEN** a seller who does not own the customer forwards the order
- **THEN** the system answers `404` and changes nothing
- **WHEN** a `FINANCE` or `ADMIN` user forwards the order
- **THEN** the system answers `403` and changes nothing

### Requirement: Finance queue

The system SHALL give `FINANCE` users the list of every order in `AWAITING_FINANCE` and of every order that finance approved and that is not yet in the ERP (`APPROVED`, `SENDING` or `SEND_ERROR` without a return to `DRAFT` since the approval), oldest forward first. Each entry MUST carry the order ID, the status, the next action (`none` for an order waiting for a decision; for an approved order, `wait` while a submission is in progress, otherwise `retry-send` or `reconcile`), the customer (ID, ERP code and name), the seller (ID and current name, or null when the order has no seller), the order total, the available credit and the excess recorded by the credit refusal that blocked it (null once a submission outcome replaced it), the justification, and the date, time and current name of the user who forwarded it. Orders in any other status, and orders that a seller sent without a finance approval, MUST NOT appear. Other roles SHALL receive `403`.

#### Scenario: Finance reads the queue

- **WHEN** a `FINANCE` user reads the queue while two orders wait and a third is still a draft
- **THEN** the system answers `200` with the two waiting orders, the one forwarded first at the top
- **AND** each entry shows the status `AWAITING_FINANCE`, the next action `none`, the total, the available credit, the excess equal to the total minus the available credit, and the justification

#### Scenario: Approved order with a send error stays in the queue

- **WHEN** a `FINANCE` user reads the queue after approving an order whose submission ended in `SEND_ERROR` without reaching the ERP
- **THEN** the entry of that order shows the status `SEND_ERROR` and the next action `retry-send`

#### Scenario: Orders that do not belong to finance

- **WHEN** the queue is read while one order was sent to the ERP after approval and another ended in `SEND_ERROR` after a seller's send without approval
- **THEN** neither order appears

#### Scenario: Empty queue

- **WHEN** no order waits for finance
- **THEN** the system answers `200` with an empty list

#### Scenario: Another role reads the queue

- **WHEN** a `SELLER`, `MANAGER` or `ADMIN` user reads the queue
- **THEN** the system answers `403`

### Requirement: Finance approval submits the order to the ERP

The system SHALL let only `FINANCE` users approve an order in `AWAITING_FINANCE`. The approval SHALL move the order to `APPROVED` and record the transition with the finance user and the reason `finance-approved`, then submit the order through the same submission flow as a seller's send, with the same single-dispatch guarantee (RN-07), the same validation of current products, and the same handling of every ERP outcome. For an approved order the insufficient credit MUST NOT block the submission (RN-03), while a customer that is not active MUST still refuse it (RN-02). The approval SHALL answer `200` with the submission result even when the submission did not reach `SENT_TO_ERP`, because the approval itself is recorded. While the order is approved and not yet in the ERP, only `FINANCE` SHALL start a new submission attempt: a new approval of an approved order in `APPROVED`, `SENDING` or `SEND_ERROR` SHALL resume its submission with the same single-dispatch guarantee and without recording a new approval, and a send by a `SELLER` or `MANAGER` MUST be refused with `409 order-finance-resend` before any ERP request. Every submission result SHALL tell whether the order is approved by finance, so the seller knows who resends it. While a later submission attempt of the same order follows the approval without the order returning to `DRAFT`, the approval SHALL keep allowing the excess. Any return to `DRAFT` MUST void the approval.

#### Scenario: Approval sends the order once

- **WHEN** a `FINANCE` user approves a waiting order whose total exceeds the available credit
- **THEN** the system answers `200` with the status `SENT_TO_ERP` and the ERP order number
- **AND** the ERP received exactly one order with the portal reference of this order
- **AND** the history shows `AWAITING_FINANCE` to `APPROVED` by the finance user, `APPROVED` to `SENDING`, and `SENDING` to `SENT_TO_ERP`

#### Scenario: Two approvals at the same time

- **WHEN** two approvals of the same order run concurrently
- **THEN** the ERP receives at most one order for it and the history records a single approval

#### Scenario: ERP unavailable after approval

- **WHEN** the ERP cannot receive the approved order
- **THEN** the approval answers `200` with the status `SEND_ERROR` and the outcome `order-send-unavailable`
- **AND** a new approval of that order by finance retries it without a credit block and without a new approval entry in the history, and the ERP receives the order once

#### Scenario: Customer no longer active

- **WHEN** finance approves an order whose customer is no longer active in the ERP
- **THEN** the approval answers `200` with the status `DRAFT` and the outcome `order-credit-blocked` with `customer-not-active`
- **AND** the ERP received no order

#### Scenario: A return to draft voids the approval

- **WHEN** the submission of an approved order returns it to `DRAFT` because an ERP price changed, and the seller then sends the repriced draft with the price confirmation while the credit is still insufficient
- **THEN** the submission is refused with `order-credit-blocked` and `insufficient-credit`, the order stays in `DRAFT`, and the ERP receives no order

#### Scenario: Finance cannot use the seller send route

- **WHEN** a `FINANCE` user sends, or reads the send status of, an approved order through the seller send route
- **THEN** the system answers `403` and the ERP receives nothing

#### Scenario: Only finance resends an approved order

- **WHEN** the order's seller or a `MANAGER` sends an approved order in `APPROVED`, `SENDING` or `SEND_ERROR` through the seller send route
- **THEN** the system answers `409` with the problem type `order-finance-resend`, changes nothing, and the ERP receives nothing
- **AND** the send status read by the seller still answers `200`, with the indication that finance resends the order

#### Scenario: Order not waiting for finance

- **WHEN** finance approves an order in `DRAFT`, `REJECTED` or `SENT_TO_ERP`, or an order in `SEND_ERROR` that a seller sent without a finance approval
- **THEN** the system answers `409` with the problem type `order-not-awaiting-finance` and changes nothing

#### Scenario: Another role approves

- **WHEN** a `SELLER`, `MANAGER` or `ADMIN` user approves a waiting order
- **THEN** the system answers `403`, the order stays in `AWAITING_FINANCE`, and the ERP receives nothing

### Requirement: Finance rejection with a reason

The system SHALL let only `FINANCE` users reject an order in `AWAITING_FINANCE` with a reason of 1 to 500 characters after trimming. The rejection SHALL store the trimmed reason, move the order to `REJECTED`, and record the transition with the finance user and the reason `finance-rejected`. A rejected order MUST NOT be forwarded, approved, edited or sent again.

#### Scenario: Finance rejects with a reason

- **WHEN** a `FINANCE` user rejects a waiting order with the reason "Customer has overdue invoices"
- **THEN** the system answers `200` with the status `REJECTED` and the trimmed reason
- **AND** the history gains one entry from `AWAITING_FINANCE` to `REJECTED` with the finance user and the reason `finance-rejected`

#### Scenario: Missing reason

- **WHEN** the reason is missing, blank after trimming, or longer than 500 characters
- **THEN** the system answers `400` and the order stays in `AWAITING_FINANCE`

#### Scenario: Order already decided

- **WHEN** finance rejects an order that is not in `AWAITING_FINANCE`
- **THEN** the system answers `409` with `order-not-awaiting-finance` and changes nothing

#### Scenario: Another role rejects

- **WHEN** a `SELLER`, `MANAGER` or `ADMIN` user rejects a waiting order
- **THEN** the system answers `403` and the order stays in `AWAITING_FINANCE`

### Requirement: Seller sees the finance decision

The tracked order detail SHALL include the justification sent to finance and the rejection reason, each null when absent, together with the status history that names who decided and when.

#### Scenario: Rejected order in My orders

- **WHEN** the seller reads the detail of an order that finance rejected
- **THEN** the detail shows the status `REJECTED`, the justification, the rejection reason, and the history entry by the finance user

#### Scenario: Order never forwarded

- **WHEN** the seller reads the detail of an order that was never forwarded
- **THEN** the justification and the rejection reason are null

### Requirement: Published contract of the finance operations

The published API contract SHALL describe the forward, the finance queue, the approval and the rejection with their request bodies, responses and problem types, generated from the same schemas that validate them.

#### Scenario: Contract lists the finance operations

- **WHEN** the API contract is generated
- **THEN** it contains `POST /api/v1/orders/{id}/forward`, `GET /api/v1/orders/finance-queue`, `POST /api/v1/orders/{id}/approve` and `POST /api/v1/orders/{id}/reject`
