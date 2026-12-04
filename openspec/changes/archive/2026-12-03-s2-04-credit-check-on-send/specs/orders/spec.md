## ADDED Requirements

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
