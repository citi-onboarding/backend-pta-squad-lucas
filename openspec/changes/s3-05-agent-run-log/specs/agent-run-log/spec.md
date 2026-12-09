## Purpose

Defines how every run of the document triage agent is recorded (what the agent did, how it ended, how long it took, how many tokens it used, and what it is estimated to cost) without keeping anything read from the document, and how an administrator reads that history with the average cost per document.

## ADDED Requirements

### Requirement: Every run of the triage agent is recorded

The system SHALL record exactly one run entry for every triage request that reaches the agent, that is, every request that passes the access check, the upload check, the file check, and the model availability check of the `document-triage` capability. The run entry SHALL be recorded whatever the outcome of the run, with one of these results: `success` (the triage answered `200`), `unreadable_pdf` (the model provider rejected the PDF, `422`), `timeout` (the 60-second limit was reached, `504`), `invalid_answer` (two invalid final answers in a row, `502`), `turns_exhausted` (no valid final answer within 6 turns, `502`), `provider_error` (any other failure of the model provider, `502`), or `internal_error` (any other failure, such as a failed database read or a result that does not match the published schema, `502`). A request that does not reach the agent SHALL NOT be recorded as a run.

#### Scenario: Successful run is recorded

- **WHEN** an allowed user uploads a readable PDF and the triage answers `200`
- **THEN** exactly one new run entry exists, with result `success`

#### Scenario: PDF rejected by the model provider is recorded

- **WHEN** the model provider rejects an uploaded PDF as unreadable and the triage answers `422`
- **THEN** exactly one new run entry exists, with result `unreadable_pdf`, in addition to the record of a file not read

#### Scenario: Run that reaches the time limit is recorded

- **WHEN** the model does not finish within 60 seconds and the triage answers `504`
- **THEN** exactly one new run entry exists, with result `timeout`

#### Scenario: Two invalid answers in a row are recorded

- **WHEN** the model gives two invalid final answers in a row and the triage answers `502`
- **THEN** exactly one new run entry exists, with result `invalid_answer`

#### Scenario: Exhausted turns are recorded

- **WHEN** the model keeps calling tools for 6 turns without a valid final answer and the triage answers `502`
- **THEN** exactly one new run entry exists, with result `turns_exhausted`

#### Scenario: Provider failure is recorded

- **WHEN** the model provider answers with a server error, a rate limit, or an authentication error and the triage answers `502`
- **THEN** exactly one new run entry exists, with result `provider_error`

#### Scenario: Internal failure is recorded

- **WHEN** a database read made by a tool fails during the run, or the result does not match the published schema, and the triage answers `502`
- **THEN** exactly one new run entry exists, with result `internal_error`

#### Scenario: Requests that never reach the agent are not recorded

- **WHEN** a triage request ends with `401`, `403`, `400`, `413`, `422` for a file that is not a PDF, or `503` because no model is configured
- **THEN** no run entry exists for that request

### Requirement: Content of a run entry

A run entry SHALL hold exactly: a unique identifier, the date and time the run started, the document type, the tools called, the tools refused, the result, the duration in whole milliseconds, the number of steps (model calls that answered), the SHA-256 of the PDF in hexadecimal, the input tokens, the output tokens, and the estimated cost. The document type SHALL be the classification of the triage (`order`, `contract`, or `other`) when the result is `success`, and SHALL be empty for every other result. The duration SHALL be measured from the start of the run (after the model availability check) until its result is known. The SHA-256 names the document without keeping any of its content, so an administrator can tie a run to a file someone reports.

#### Scenario: Steps and the document hash are recorded

- **WHEN** the model calls a tool twice and then answers, for a PDF whose SHA-256 is `H`
- **THEN** the run entry has 3 steps and the document hash `H`
- **AND** a run that ends with two invalid answers has 2 steps and the same hash

#### Scenario: Run entry of a classified order

- **WHEN** a triage of a purchase order answers `200` with `classification` equal to `order`
- **THEN** the run entry has document type `order` and result `success`

#### Scenario: Failed run has no document type

- **WHEN** a run ends with any result other than `success`
- **THEN** the run entry has an empty document type

#### Scenario: Duration is recorded

- **WHEN** a run starts and its result is known 1,250 milliseconds later, as measured by the server clock
- **THEN** the run entry has a duration of 1250

### Requirement: Tools called and tools refused are recorded

The run entry SHALL list, in the order of the calls, the name of every call the model made to one of the offered tools, including a call whose arguments were invalid; a tool called twice SHALL appear twice. The run entry SHALL list separately, in the order of the calls, the name of every call to a tool that is not offered. Such a call SHALL still be refused: the model SHALL receive an error result for it and the triage SHALL continue. Because the name of a refused tool comes from the model, only its first 64 characters SHALL be kept, and nothing else of the call (no arguments) SHALL be stored. Control characters, including the null character, SHALL be removed from those 64 characters before the name is stored, so that no name can keep the run entry from being saved. A name made only of control characters SHALL be stored as an empty text, so that the refusal is still counted. A run in which the model calls no tool SHALL have both lists empty.

#### Scenario: Tools called in order

- **WHEN** the model calls `find_customer`, then `list_receivables`, then `find_customer` again before a valid answer
- **THEN** the tools called are `find_customer`, `list_receivables`, `find_customer`, in that order, and the tools refused are empty

#### Scenario: Call with invalid arguments is a tool called

- **WHEN** the model calls `list_contracts` with invalid arguments
- **THEN** the model receives an error result, the triage continues, and `list_contracts` is listed among the tools called and not among the tools refused

#### Scenario: Tool outside the offered list is refused and recorded

- **WHEN** the model asks for a tool named `delete_customer`
- **THEN** the model receives an error result, the triage continues, `delete_customer` is listed among the tools refused, and it is not listed among the tools called

#### Scenario: Long refused name is cut

- **WHEN** the model asks for a tool whose name has 200 characters
- **THEN** the tools refused hold only the first 64 characters of that name

#### Scenario: Refused name with control characters

- **WHEN** the model asks for a tool whose name holds a null character and other control characters, and for one whose name is made only of them
- **THEN** the run entry is saved with every other field unchanged, and the tools refused hold the first name without its control characters and an empty text for the second

#### Scenario: Run without tool calls

- **WHEN** the model answers with a valid final answer without calling any tool
- **THEN** the tools called and the tools refused are both empty

### Requirement: Tokens are summed across the run

The input tokens and the output tokens of a run entry SHALL each be the sum of the input and output token counts that the model provider reported with every model answer received during the run. A model call that produced no answer (because it failed, was aborted, or the deadline was reached) SHALL add nothing. An answer received without a usable token count SHALL add zero and SHALL NOT change the outcome of the triage.

#### Scenario: Tokens of several calls are summed

- **WHEN** a run makes three model calls whose answers report 1,000, 1,200, and 1,500 input tokens and 100, 50, and 300 output tokens
- **THEN** the run entry has 3700 input tokens and 450 output tokens

#### Scenario: Failed call adds no tokens

- **WHEN** a run receives one answer reporting 1,000 input and 100 output tokens, and the next model call fails with a server error
- **THEN** the run entry has result `provider_error`, 1000 input tokens, and 100 output tokens

#### Scenario: Answer without a token count

- **WHEN** the model provider sends a valid final answer without a token count
- **THEN** the triage answers `200` and the run entry has 0 input tokens and 0 output tokens

### Requirement: Estimated cost from configured prices

The prices SHALL be read from configuration, never from code: an input price and an output price, each a whole number of US dollar cents per million tokens (the provider bills in USD; the portal shows this cost in US$, not converted to reais). When both prices are configured, the estimated cost of a run SHALL be computed exactly, in millionths of a cent, as the input tokens times the input price plus the output tokens times the output price. When either price is not configured (absent or empty), the run SHALL still be recorded with an empty estimated cost. A configured price SHALL be a whole number from 0 to 1,000,000; any other value SHALL stop the startup with an error that names the setting and does not show its value.

#### Scenario: Cost with configured prices

- **WHEN** the input price is 300 cents per million tokens, the output price is 1,500 cents per million tokens, and a run uses 3,700 input tokens and 450 output tokens
- **THEN** the estimated cost of the run entry is 1,785,000 millionths of a cent (about 1.79 cents)

#### Scenario: Prices not configured

- **WHEN** the output price is not configured and a run completes
- **THEN** the run entry is recorded with its tokens and an empty estimated cost

#### Scenario: Price of zero

- **WHEN** both prices are configured as 0 and a run completes
- **THEN** the estimated cost of the run entry is 0

#### Scenario: Malformed price stops the startup

- **WHEN** the backend starts with the input price set to `3.5`, `-1`, `abc`, or `1000001`
- **THEN** startup fails with an error that names the input price setting and does not contain the value

### Requirement: A run entry holds no document content

A run entry SHALL NOT hold the uploaded file, its filename, any text read from the document, the model's answer, the reason, the notes, the text of the steps (only their count), the customer found, any CNPJ or customer name, the arguments or results of any tool call, the requester's identity, or the model key. A refused tool name SHALL NOT be written to any log; the triage log line SHALL keep showing a refused tool as `unknown`.

#### Scenario: Document content never reaches the run entry

- **WHEN** a triage of a document containing a recognizable sentinel text, CNPJ, and customer name completes, after the model called `find_customer` with that CNPJ and that name as arguments
- **THEN** neither the stored run entry nor the history response contains the sentinel text, the CNPJ, the customer name, or the filename

#### Scenario: Refused tool name stays out of the logs

- **WHEN** the model asks for a tool named `export_sentinel_9f3a`
- **THEN** no log entry contains `export_sentinel_9f3a`, the triage log line lists that call as `unknown`, and the run entry lists `export_sentinel_9f3a` among the tools refused

### Requirement: Failing to record a run never changes the triage answer

When the run entry cannot be saved, the triage SHALL answer exactly as it would have answered with the entry saved: the same status and the same body. The failure SHALL produce one warning log entry that carries only the HTTP status of the triage, with no error message, no document data, and no part of the run entry. A save that has not finished after 2 seconds SHALL be treated as one that cannot be saved. The answer SHALL NOT wait for the save past the 60-second limit of the triage.

#### Scenario: Successful triage while the record cannot be saved

- **WHEN** a triage would answer `200` and saving the run entry fails
- **THEN** the response is the same `200` with the same body, and one warning carrying only the status is logged

#### Scenario: Failed triage while the record cannot be saved

- **WHEN** a triage would answer `502` after two invalid answers in a row and saving the run entry fails
- **THEN** the response is the same `502` Problem Details

#### Scenario: Save that does not finish

- **WHEN** a triage would answer `200` and saving the run entry never finishes
- **THEN** after 2 seconds of waiting for the save the response is the same `200` with the same body, and one warning carrying only the status is logged

#### Scenario: Save that does not finish at the time limit

- **WHEN** a triage reaches the 60-second limit and saving the run entry never finishes
- **THEN** the `504` is answered without waiting for the save, and one warning carrying only the status is logged once the save has had 2 seconds

#### Scenario: Save that does not finish close to the time limit

- **WHEN** the result of a triage is known 59.5 seconds after the run started and saving the run entry never finishes
- **THEN** the response is sent at 60 seconds

### Requirement: Only administrators read the run history

`GET /api/v1/triage/runs` SHALL be answered only for a request authenticated by a valid session of a user with role `ADMIN`, with the session credential resolved as for the other role-restricted operations. A request without a credential, with a malformed or unknown credential, or with the credential of an ended or expired session SHALL receive `401` Problem Details with `WWW-Authenticate: Bearer`. A user with role `SELLER`, `MANAGER`, or `FINANCE` SHALL receive `403` Problem Details. The static administrator token SHALL NOT grant access. The access check SHALL happen before the query is validated.

#### Scenario: Administrator reads the history

- **WHEN** a user with role `ADMIN` calls `GET /api/v1/triage/runs` with a valid session
- **THEN** the response is `200`

#### Scenario: Request without a valid session

- **WHEN** `GET /api/v1/triage/runs` is called without a credential or with the credential of an expired session
- **THEN** the response is `401` Problem Details with `WWW-Authenticate: Bearer`

#### Scenario: Other roles are forbidden

- **WHEN** a user with role `SELLER`, `MANAGER`, or `FINANCE` calls `GET /api/v1/triage/runs` with a valid session
- **THEN** the response is `403` Problem Details and no run is returned

#### Scenario: Static administrator token grants nothing

- **WHEN** a request carries the configured static administrator token as a Bearer credential
- **THEN** the response is `401`

#### Scenario: Access is checked before the query

- **WHEN** a user with role `SELLER` calls `GET /api/v1/triage/runs?limit=abc`
- **THEN** the response is `403`, not `400`

### Requirement: Run history content, order, and limit

The `200` body SHALL be a JSON object with exactly two fields: `averageCostPerDocumentMicrocents` first, then `runs`. `runs` SHALL list the most recent run entries, ordered by start date and time from the newest to the oldest and, for equal start times, by identifier descending. Each item SHALL hold exactly `id`, `startedAt` (ISO 8601 date and time in UTC), `documentType` (`order`, `contract`, `other`, or null), `result`, `toolsCalled` (list of texts), `toolsRefused` (list of texts), `durationMs`, `steps`, `documentSha256` (64 lowercase hexadecimal characters, or null for runs saved before it was recorded), `inputTokens`, `outputTokens`, and `estimatedCostMicrocents` (whole number of millionths of a US dollar cent, or null). The optional `limit` query parameter SHALL set the maximum number of runs returned; it defaults to 50 and SHALL be a whole number from 1 to 100. An invalid `limit` SHALL be answered with `400` Problem Details. The response SHALL be validated against the published schema before it is sent.

#### Scenario: Newest first

- **WHEN** an administrator lists the runs and three runs exist, started at 10:00, 10:05, and 10:02 of the same day
- **THEN** the runs are returned in the order 10:05, 10:02, 10:00

#### Scenario: Default limit

- **WHEN** an administrator lists the runs without `limit` and 60 runs exist
- **THEN** exactly the 50 newest runs are returned

#### Scenario: Limit applies

- **WHEN** an administrator lists the runs with `limit=2` and three runs exist
- **THEN** only the two newest runs are returned

#### Scenario: Invalid limit

- **WHEN** an administrator lists the runs with `limit=0`, `limit=101`, or `limit=abc`
- **THEN** the response is `400` Problem Details

#### Scenario: Empty history

- **WHEN** an administrator lists the runs and no run exists
- **THEN** the response is `200` with `averageCostPerDocumentMicrocents` equal to null and an empty `runs` list

#### Scenario: Run fields are shown

- **WHEN** an administrator lists the runs and one successful run of a contract exists that called `find_customer`, refused `drop_all`, took 2,000 milliseconds, used 3,700 input and 450 output tokens, and cost 1,785,000 millionths of a cent
- **THEN** that item has `documentType` `contract`, `result` `success`, `toolsCalled` `["find_customer"]`, `toolsRefused` `["drop_all"]`, `durationMs` 2000, `inputTokens` 3700, `outputTokens` 450, and `estimatedCostMicrocents` 1785000

### Requirement: Average cost per document

`averageCostPerDocumentMicrocents` SHALL be the average estimated cost of all recorded run entries that have an estimated cost, whatever their result, rounded to the nearest whole millionth of a cent (halves rounded up). Run entries without an estimated cost SHALL be ignored. The average SHALL be computed over all recorded runs, not only the runs returned by `limit`. When no run entry has an estimated cost, the value SHALL be null.

#### Scenario: Average of runs with a cost

- **WHEN** three runs exist with estimated costs of 1,000,000, 2,000,000, and 3,000,001 millionths of a cent
- **THEN** `averageCostPerDocumentMicrocents` is 2000000

#### Scenario: Runs without a cost are ignored

- **WHEN** two runs exist with estimated costs of 1,000,000 and 2,000,000, and one run has no estimated cost
- **THEN** `averageCostPerDocumentMicrocents` is 1500000

#### Scenario: Average is not limited by the page

- **WHEN** three runs with a cost exist and an administrator lists the runs with `limit=1`
- **THEN** `runs` holds one run and `averageCostPerDocumentMicrocents` is the average of the three runs

#### Scenario: No run has a cost

- **WHEN** runs exist but none has an estimated cost
- **THEN** `averageCostPerDocumentMicrocents` is null

### Requirement: Run history contract published in OpenAPI

The published OpenAPI document SHALL describe `GET /api/v1/triage/runs` with its `limit` query parameter, the `200` response schema, and the Problem Details responses `400`, `401`, and `403`. Its summary SHALL end with "(administrators only)", its `401` description SHALL be "Administrator credentials are required" (as for the other administrator-only routes), and its `403` description SHALL be "Administrator role is required".

#### Scenario: Contract lists the route and its statuses

- **WHEN** the OpenAPI document is generated
- **THEN** it holds `GET /api/v1/triage/runs` with the `limit` parameter and the responses `200`, `400`, `401`, and `403`, with the stated summary ending and descriptions
