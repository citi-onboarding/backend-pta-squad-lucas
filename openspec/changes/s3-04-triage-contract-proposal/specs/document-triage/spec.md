## MODIFIED Requirements

### Requirement: Triage result of a readable PDF

For a valid triage request the system SHALL answer `200` with a JSON body containing exactly these fields: `classification`, `reason`, `customer`, `notes`, `steps`, and `contractProposal`. `classification` SHALL be one of `order`, `contract`, or `other`. `reason` SHALL be a non-empty text explaining the classification. `notes` SHALL be a list of texts (possibly empty). `customer` SHALL be an object with `outcome` (`confirmed`, `needs_choice`, or `not_found`), `match` (the confirmed customer, otherwise null), and `options` (a list of customers, possibly empty, referred to below simply as `options`). `steps` SHALL be a list of steps as defined in the step by step requirement. `contractProposal` SHALL be `null` unless `classification` is `contract`, in which case it SHALL be the contract proposal defined by the `contract-proposal` capability. The body SHALL NOT contain credit, overdue, or contract status. Outside `contractProposal` it SHALL NOT contain any amount or date computed by the system; inside `contractProposal` the dates, the notice days, and the amount SHALL be computed by code and never taken from the model as computed values (`RN-19`). `reason`, `notes`, and the descriptions of `steps` SHALL be written in Brazilian Portuguese.

#### Scenario: Purchase order is classified

- **WHEN** an allowed user uploads a readable PDF that the model identifies as a purchase order
- **THEN** the response is `200` with `classification` equal to `order`, a non-empty `reason`, the fields `customer`, `notes`, and `steps`, and `contractProposal` equal to `null`

#### Scenario: Contract is classified

- **WHEN** an allowed user uploads a readable PDF that the model identifies as a contract
- **THEN** the response is `200` with `classification` equal to `contract`, a non-empty `reason`, and a `contractProposal` object

#### Scenario: Any other document is classified as other

- **WHEN** an allowed user uploads a readable PDF that is neither a purchase order nor a contract
- **THEN** the response is `200` with `classification` equal to `other`, a non-empty `reason` explaining why, and `contractProposal` equal to `null`

#### Scenario: Result carries no computed business status

- **WHEN** an allowed user uploads a readable PDF of a customer that has overdue receivables and an expiring contract
- **THEN** the `200` body contains no credit, overdue, or contract-status information, and holds only the fields `classification`, `reason`, `customer`, `notes`, `steps`, and `contractProposal`

#### Scenario: Computed values appear only in the contract proposal

- **WHEN** an allowed user uploads a readable purchase order
- **THEN** the `200` body holds no date or amount computed by the system
