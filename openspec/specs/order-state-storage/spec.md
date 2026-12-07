# Order State Storage Specification

## Purpose

Defines how orders and their items are stored, including the closed list of order states, so that the order flow of the next sprint can rely on a stable structure.

## Requirements

### Requirement: Closed order states

The system SHALL accept only these order states: `DRAFT`, `SENDING`, `SENT_TO_ERP`, `SEND_ERROR`, `CREDIT_BLOCKED`, `AWAITING_FINANCE`, `APPROVED` and `REJECTED`.

#### Scenario: Each defined state is accepted

- **WHEN** an order is saved with any one of the 8 states
- **THEN** the order is stored with that state

#### Scenario: Unknown state is rejected

- **WHEN** an order is saved with a state outside the list
- **THEN** the save is rejected

### Requirement: Order totals and items in cents

The system SHALL store the order total, each item's unit price and each item's subtotal as whole numbers of cents, and SHALL tie every item to an existing order and an existing product.

#### Scenario: Order with items

- **WHEN** an order is saved with two items
- **THEN** reading the order returns both items with their quantities and cent values

#### Scenario: Item of a missing product is rejected

- **WHEN** an order item is saved for a product that does not exist
- **THEN** the save is rejected

### Requirement: Unique send key

The system SHALL keep each order send key unique, so that the same order cannot be registered twice for sending.

#### Scenario: Duplicate send key is rejected

- **WHEN** an order is saved with a send key that another order already has
- **THEN** the save is rejected

### Requirement: Order ownership

The system SHALL tie every order to an existing customer. A manager-created draft SHALL be storable without an assigned seller. When an order has an assigned seller, that reference SHALL point to an existing user.

#### Scenario: Order for a missing customer is rejected

- **WHEN** an order is saved for a customer that does not exist
- **THEN** the save is rejected

#### Scenario: Order for a missing seller is rejected

- **WHEN** an order is explicitly assigned to a user that does not exist
- **THEN** the save is rejected

#### Scenario: Manager draft has no assigned seller

- **WHEN** an order created by a manager is saved for an existing customer without a seller assignment
- **THEN** the order is stored with an empty seller assignment, and existing orders retain their seller references

### Requirement: Order status history

The system SHALL record each new draft's initial status and every later committed status change with the order, previous and next status, actor, date and time, and a reason code when applicable. When an ERP acceptance differs from the reviewed amount or any reviewed line price, the acceptance entry SHALL record the reviewed and ERP totals and their signed difference in cents. History SHALL be ordered by time with a consistent order within the same instant. Initial creation and each transition SHALL be atomic with the corresponding entry. Existing orders can have no initial entry.

#### Scenario: Record the discrepancy when acceptance is recovered

- **WHEN** consultation recovers a matching received order whose total or line price differs from the review
- **THEN** the acceptance and its price discrepancy are stored together, and the history exposes the reviewed total, ERP total and ERP total minus reviewed total

#### Scenario: Replay draft creation without duplicating history

- **WHEN** a draft is created and its creation is repeated, including concurrently
- **THEN** exactly one initial history entry records the original actor and time, no previous status, and next status `DRAFT`

#### Scenario: Read transitions from failed submission to acceptance

- **WHEN** one actor attempts a submission that moves from `DRAFT` to `SENDING` to `SEND_ERROR` and another authorized actor recovers it to `SENT_TO_ERP`
- **THEN** the history contains each committed transition in order with its own actor, time and applicable reason

#### Scenario: Roll back a failed history write

- **WHEN** the status and associated history entry cannot both be written
- **THEN** neither the new status nor the history entry is visible

#### Scenario: Start history for an existing draft

- **WHEN** an order created before status history was available changes status
- **THEN** its history starts with that transition and the order remains readable

### Requirement: Refusal history reason

When the ERP definitively refuses a submission and the order returns from `SENDING` to `DRAFT`, the system SHALL record that transition in the order history with the fixed reason code `order-erp-refused`, the actor of the attempt and the time. The history entry SHALL be written atomically with the status change and SHALL NOT contain ERP message text.

#### Scenario: Record the refusal transition

- **WHEN** the ERP refuses a submission and the order returns to `DRAFT`
- **THEN** the history ends with a `SENDING` to `DRAFT` entry whose reason is `order-erp-refused`, and the status and entry are visible together

#### Scenario: Roll back a failed refusal write

- **WHEN** the status change or the history entry of a refusal cannot be written
- **THEN** neither the `DRAFT` status nor the entry is visible
