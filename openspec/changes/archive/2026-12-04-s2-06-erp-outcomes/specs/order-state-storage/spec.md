## ADDED Requirements

### Requirement: Refusal history reason

When the ERP definitively refuses a submission and the order returns from `SENDING` to `DRAFT`, the system SHALL record that transition in the order history with the fixed reason code `order-erp-refused`, the actor of the attempt and the time. The history entry SHALL be written atomically with the status change and SHALL NOT contain ERP message text.

#### Scenario: Record the refusal transition

- **WHEN** the ERP refuses a submission and the order returns to `DRAFT`
- **THEN** the history ends with a `SENDING` to `DRAFT` entry whose reason is `order-erp-refused`, and the status and entry are visible together

#### Scenario: Roll back a failed refusal write

- **WHEN** the status change or the history entry of a refusal cannot be written
- **THEN** neither the `DRAFT` status nor the entry is visible
