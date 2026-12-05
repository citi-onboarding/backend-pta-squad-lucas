## ADDED Requirements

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
