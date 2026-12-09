## MODIFIED Requirements

### Requirement: The agent can only read

The agent SHALL have only read tools: find customer, list receivables, list products, and list contracts. No operation of a triage SHALL create, change, or delete any customer, receivable, product, contract, order, or user data. Each tool call SHALL return at most 20 records, in a stable order. A tool call with invalid arguments or an unknown tool name SHALL give the model an error result and SHALL NOT end the triage by itself. A call to an unknown tool name SHALL also be recorded as a refused tool in the run entry, as defined by the `agent-run-log` capability.

#### Scenario: Triage changes no business data

- **WHEN** a triage completes with any outcome
- **THEN** the customer, receivable, product, contract, order, and user data are unchanged

#### Scenario: Tool result is limited to 20 records

- **WHEN** the model searches a table that holds more than 20 matching records
- **THEN** the tool result given to the model holds exactly 20 records, always the same ones for the same data

#### Scenario: Invalid tool call

- **WHEN** the model calls a tool with invalid arguments or asks for a tool that does not exist
- **THEN** the model receives an error result for that call and the triage continues

#### Scenario: Unknown tool is recorded as refused

- **WHEN** the model asks for a tool that does not exist
- **THEN** the run entry of that triage lists the requested name among the tools refused

#### Scenario: Only read tools are offered

- **WHEN** a triage runs
- **THEN** the set of tools offered to the model contains only the four read tools

### Requirement: Final answer is validated and turns are limited

The agent SHALL use at most 6 model turns per triage, each model response counting as one turn. The model's final answer SHALL be a JSON document validated against the expected shape before it is used. An invalid final answer SHALL consume a turn and be sent back to the model with corrective feedback. When the model response that follows an invalid final answer is again an invalid final answer (two invalid final answers in a row, with no tool call between them), the system SHALL stop calling the model and answer `502`. A response that calls tools between two invalid final answers SHALL break the sequence. When no valid final answer exists after 6 turns, the system SHALL answer `502`. In both cases the only data saved SHALL be the run entry of the failed run.

#### Scenario: Valid answer on the first turn

- **WHEN** the model's first response is a valid final answer
- **THEN** the response is `200` after one turn

#### Scenario: Invalid answer is retried

- **WHEN** the model's first final answer is invalid and its second is valid
- **THEN** the second turn receives corrective feedback about the invalid answer and the response is `200`

#### Scenario: Two invalid answers in a row

- **WHEN** the model's first and second responses are both invalid final answers
- **THEN** the model is called exactly 2 times, the response is `502` Problem Details with `detail` equal to "The triage could not be completed. Try again.", and the only new record is a run entry with result `invalid_answer`

#### Scenario: Invalid answers separated by a tool call

- **WHEN** the model gives an invalid final answer, then calls a tool, then gives another invalid final answer, then a valid one
- **THEN** the response is `200` after 4 turns

#### Scenario: Turns exhausted

- **WHEN** the model never produces a valid final answer within 6 turns, by calling tools or by invalid answers that are never two in a row
- **THEN** the response is `502` Problem Details with `detail` equal to "The triage could not be completed. Try again." and the only new record is a run entry with result `turns_exhausted`

#### Scenario: Seventh turn is never requested

- **WHEN** the model keeps calling tools for more than 6 turns
- **THEN** the model is called at most 6 times

### Requirement: Hard time limit

Every triage SHALL end within 60 seconds, counted from the moment the request passes the file check, whatever the number of pages of the document. When the limit is reached, the system SHALL stop calling the model and answer `504` Problem Details with `detail` equal to "Triage exceeded the 60-second limit. Try again." A document with more than 3 pages SHALL NOT be rejected for its page count. The only data saved for such a triage SHALL be the run entry of the failed run.

#### Scenario: Model too slow

- **WHEN** the model does not finish within 60 seconds
- **THEN** the response is `504` with the stated `detail`, no further model call is made, and the only new record is a run entry with result `timeout`

#### Scenario: Document with more than 3 pages

- **WHEN** an allowed user uploads a readable PDF of 5 pages and the model answers in time
- **THEN** the response is `200`

#### Scenario: Time spent across several turns counts

- **WHEN** each of several turns is fast but their total passes 60 seconds
- **THEN** the response is `504`

### Requirement: Provider failures

When the model provider fails for any reason other than rejecting the PDF as unreadable, such as an authentication error, a rate limit, a server error, or an unreachable network, the system SHALL answer `502` Problem Details with `detail` equal to "The triage could not be completed. Try again.". The `detail` SHALL NOT contain the provider's message, any key, or any part of the document. The only data saved SHALL be the run entry of the failed run, which SHALL NOT contain the provider's message either.

#### Scenario: Provider unavailable

- **WHEN** the model provider answers with a server error
- **THEN** the response is `502` with the stated `detail` and the only new record is a run entry with result `provider_error`

#### Scenario: Provider rejects the credential

- **WHEN** the model provider rejects the configured key
- **THEN** the response is `502` with the stated `detail`, which does not contain the key or the provider's message, and the run entry contains neither

### Requirement: Nothing is saved from the document

A triage SHALL NOT store the uploaded file, its content, the reason, the notes, the text of the steps, or the customer found. The only stored data of this capability SHALL be the record of a file not read and the run entry defined by the `agent-run-log` capability. The run entry keeps the classification only as its document type and keeps nothing else of the result.

#### Scenario: Successful triage stores nothing

- **WHEN** a triage ends with `200`
- **THEN** nothing from the document or the result is stored: exactly one new run entry exists because of that request and no other new record exists in any table

#### Scenario: Failed triage stores no result

- **WHEN** a triage ends with `413`, `502`, `503`, or `504`
- **THEN** no result is stored: a `413` or `503` leaves no new record in any table, and a `502` or `504` leaves exactly one new run entry and no other new record
