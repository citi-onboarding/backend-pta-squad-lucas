## MODIFIED Requirements

### Requirement: Triage result of a readable PDF

For a valid triage request the system SHALL answer `200` with a JSON body containing exactly these fields: `classification`, `reason`, `customer`, `notes`, `steps`, and `orderProposal`. `classification` SHALL be one of `order`, `contract`, or `other`. `reason` SHALL be a non-empty text explaining the classification. `notes` SHALL be a list of texts (possibly empty). `customer` SHALL be an object with `outcome` (`confirmed`, `needs_choice`, or `not_found`), `match` (the confirmed customer, otherwise null), and `options` (a list of customers, possibly empty, referred to below simply as `options`). `steps` SHALL be a list of steps as defined in the step by step requirement. `orderProposal` SHALL be `null` unless `classification` is `order`, in which case it SHALL be the order proposal defined by the `order-draft-proposal` capability. Outside `orderProposal` the body SHALL NOT contain credit, overdue, or contract status, nor any amount or date computed by the system; inside `orderProposal` the quantities, amounts, credit, overdue counts, and alerts SHALL be computed by code and never taken from the model as computed values (`RN-19`). `reason`, `notes`, and the descriptions of `steps` SHALL be written in Brazilian Portuguese.

#### Scenario: Purchase order is classified

- **WHEN** an allowed user uploads a readable PDF that the model identifies as a purchase order
- **THEN** the response is `200` with `classification` equal to `order`, a non-empty `reason`, the fields `customer`, `notes`, and `steps`, and an `orderProposal` object

#### Scenario: Contract is classified

- **WHEN** an allowed user uploads a readable PDF that the model identifies as a contract
- **THEN** the response is `200` with `classification` equal to `contract`, a non-empty `reason`, and `orderProposal` equal to `null`

#### Scenario: Any other document is classified as other

- **WHEN** an allowed user uploads a readable PDF that is neither a purchase order nor a contract
- **THEN** the response is `200` with `classification` equal to `other`, a non-empty `reason` explaining why, and `orderProposal` equal to `null`

#### Scenario: Result carries no computed business status

- **WHEN** an allowed user uploads a readable contract of a customer that has overdue receivables and an expiring contract
- **THEN** the `200` body contains no credit, overdue, or contract-status information, and holds only the fields `classification`, `reason`, `customer`, `notes`, `steps`, and `orderProposal`

### Requirement: Visible step by step

The `steps` list SHALL show what the agent did, in order, as items of kind `read`, `query`, or `conclusion`, each with a non-empty `description`. The list SHALL hold one `read` step for the document, one `query` step for every tool call the agent made (in the order made), and `conclusion` steps for the classification and for the customer outcome. For a document classified as `order`, the list SHALL end with one more `conclusion` step stating how many lines were read, how many were linked to the catalog, and how many are left for review, with no line text, price, or quantity. The list SHALL describe only steps that really happened.

#### Scenario: Steps of a triage with queries

- **WHEN** the agent calls the find customer tool once and the list receivables tool once before answering
- **THEN** `steps` starts with one `read` step, continues with two `query` steps in the order of the calls, and ends with a `conclusion` step for the classification and a `conclusion` step for the customer outcome

#### Scenario: Steps of a triage without queries

- **WHEN** the agent answers without calling any tool
- **THEN** `steps` holds one `read` step and the `conclusion` steps, and no `query` step

#### Scenario: Customer conclusion reflects the rules

- **WHEN** the customer outcome is decided as `needs_choice`
- **THEN** the customer `conclusion` step says that a person must choose the customer, whatever the model claimed

#### Scenario: Order lines conclusion

- **WHEN** a triage of an order reads four lines, three linked and one for review
- **THEN** after the classification and customer conclusions, the last step is a `conclusion` stating 4 lines read, 3 linked, and 1 for review, with no line text, price, or quantity
