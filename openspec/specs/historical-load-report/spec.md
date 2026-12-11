# historical-load-report Specification

## Purpose

Lets an administrator see what each run of the historical load did: how many rows of each spreadsheet were read, corrected, discarded and left pending, which problems were found grouped by type, and the original row and reason of each problem (RN-16, RN-09).

## Requirements

### Requirement: Each load run records a summary per file

Every run of the historical load that writes to the database SHALL record, for each of its three source files, the run id, the source file name, the counts of rows read, loaded, corrected, discarded and pending, and the number of loaded rows per correction type, with `read = loaded + discarded + pending`. A run that writes nothing (dry run) SHALL record no summary. The summary SHALL be written in the same transaction as the loaded records and issues, so a failed run leaves no summary.

#### Scenario: A run records one summary per file

- **WHEN** the load runs against the database with the customers, orders and receivables files
- **THEN** three summaries exist for that run id, one per source file, each with the five counts printed for that file in the terminal and its corrections by type

#### Scenario: Counts are balanced

- **WHEN** a summary is recorded for a file
- **THEN** its read count equals loaded + discarded + pending

#### Scenario: Unbalanced counts stop the run

- **GIVEN** the counts of a file do not add up to its read count
- **WHEN** the load runs
- **THEN** it stops with an error naming that file, and nothing of the run is written

#### Scenario: Running again does not double the numbers

- **WHEN** the load runs twice with the same three files
- **THEN** the latest run has three summaries whose counts equal those of the first run

#### Scenario: Dry run records nothing

- **WHEN** the load runs with `--dry-run`
- **THEN** no summary is recorded

### Requirement: Corrected rows are counted

The load SHALL count as corrected each loaded row that carries at least one recorded correction (order items and receivables) or at least one ERP divergence in which the ERP prevailed (customers). Corrected SHALL be a part of loaded and SHALL NOT change the balance `read = loaded + discarded + pending`. For each correction type (for example `customer_resolved_by_name`, `product_resolved_by_description`, `status_reconciled_from_payment_date`, `reconciled_with_reversal_entry`, and for customers each `erp_override_*` divergence) the load SHALL count the loaded rows that carry it, each row at most once per type. The terminal report SHALL print the corrected count of each file.

#### Scenario: Order item resolved by description is corrected

- **WHEN** an order item is loaded after its product was resolved from the description
- **THEN** the orders file counts that row as loaded and as corrected

#### Scenario: Row loaded without corrections is not corrected

- **WHEN** a row is loaded without any recorded correction or divergence
- **THEN** it counts as loaded and not as corrected

#### Scenario: Customer with an ERP divergence is corrected

- **WHEN** a customers row is loaded and its spreadsheet credit limit differs from the ERP
- **THEN** the customers file counts that row as corrected once, however many fields diverge

#### Scenario: Corrections are counted by type

- **WHEN** three receivables are loaded, two with `customer_resolved_by_name` and one with both `customer_resolved_by_name` and `status_reconciled_from_payment_date`
- **THEN** the receivables file counts 3 corrected rows, `customer_resolved_by_name` 3 and `status_reconciled_from_payment_date` 1

#### Scenario: Terminal prints corrected

- **WHEN** the load finishes
- **THEN** the line of each file in the terminal shows read, loaded, corrected, discarded and pending

### Requirement: Administrators read the report of the latest run

`GET /api/v1/historical-load/report` SHALL return the latest run (the run whose summaries were recorded last) with its run id and recording time, and one entry per source file of that run, ordered by source file name, with the counts read, loaded, corrected, discarded and pending and its corrections by type, ordered by count descending and then by type. Each file entry SHALL list the load issues of that run and file grouped by problem type and outcome, groups ordered by problem type and, within the same problem type, by outcome in the order `PENDING`, `DISCARDED`, `ERP_PREVAILED`, empty last, each group with its count and its issues ordered by row number; each issue SHALL carry its id, row number and key. Issues recorded by older runs and not found again by the latest run SHALL NOT appear. When no run has recorded a summary, the response SHALL be `200` with an empty run and no files.

#### Scenario: Report shows the numbers of the latest run

- **WHEN** two runs recorded summaries and an administrator calls the report
- **THEN** the response is `200` with the run id of the second run and, for each of its files, the counts and corrections by type recorded by that run

#### Scenario: Corrections by type are listed

- **WHEN** the latest run recorded for the orders file `product_resolved_by_description` 12 and `customer_resolved_by_name` 30
- **THEN** the orders entry lists `customer_resolved_by_name` 30 before `product_resolved_by_description` 12

#### Scenario: Issues are grouped by problem type

- **WHEN** the latest run recorded two `missing_customer_id` pending issues and one `discarded_duplicate_after_cleaning` discard for the receivables file
- **THEN** the receivables entry has a group `missing_customer_id` with outcome `PENDING` and count 2, and a group `discarded_duplicate_after_cleaning` with outcome `DISCARDED` and count 1, each issue with its id, row number and key

#### Scenario: Same problem type with two outcomes

- **WHEN** the latest run recorded a `missing_customer_id` issue with outcome `DISCARDED` and another with outcome `PENDING` for the same file
- **THEN** the file entry lists the `PENDING` group before the `DISCARDED` group

#### Scenario: ERP divergences appear as a problem type

- **WHEN** the latest run recorded an `erp_override_credit_limit` issue with outcome `ERP_PREVAILED`
- **THEN** the customers entry has a group `erp_override_credit_limit` with outcome `ERP_PREVAILED`

#### Scenario: Issues no longer found are hidden

- **WHEN** an issue was recorded by an older run and the latest run did not find it again
- **THEN** the report does not list it

#### Scenario: No run recorded yet

- **WHEN** no summary has been recorded and an administrator calls the report
- **THEN** the response is `200` with an empty run and an empty list of files

### Requirement: Administrators read one issue with its original row

`GET /api/v1/historical-load/issues/{id}` SHALL return the issue with that id: its id, run id, source file, row number, problem type, outcome, key, original row (each column name with its text value or empty, in the column order of the spreadsheet). An issue recorded before outcome and original row were kept SHALL be returned with both empty. An id that is not a UUID SHALL receive `400` Problem Details; an unknown id SHALL receive `404` Problem Details.

#### Scenario: Issue detail shows the original row and the reason

- **WHEN** an administrator opens a pending `missing_customer_id` issue of row 415 of `titulos.csv`
- **THEN** the response is `200` with the problem type `missing_customer_id`, outcome `PENDING`, row number 415 and the original row with every column of that spreadsheet row, in the order of the spreadsheet columns

#### Scenario: Older issue without original row

- **WHEN** an administrator opens an issue recorded before this change
- **THEN** the response is `200` with an empty outcome and an empty original row

#### Scenario: Unknown issue

- **WHEN** an administrator opens an id that does not exist
- **THEN** the response is `404` Problem Details

#### Scenario: Malformed id

- **WHEN** an administrator opens the id `abc`
- **THEN** the response is `400` Problem Details

### Requirement: Only administrators read the load report

`GET /api/v1/historical-load/report` and `GET /api/v1/historical-load/issues/{id}` SHALL be answered only for a request authenticated by a valid session of a user with role `ADMIN`, with the session credential resolved as for the other role-restricted operations. A request without a credential, with a malformed or unknown credential, or with the credential of an ended or expired session SHALL receive `401` Problem Details with `WWW-Authenticate: Bearer`. A user with role `SELLER`, `MANAGER`, or `FINANCE` SHALL receive `403` Problem Details. The static administrator token SHALL NOT grant access. The access check SHALL happen before the issue id is validated. The original rows SHALL NOT be written to logs.

#### Scenario: Administrator reads the report

- **WHEN** a user with role `ADMIN` calls the report with a valid session
- **THEN** the response is `200`

#### Scenario: Request without a valid session

- **WHEN** the report or an issue is requested without a credential or with the credential of an expired session
- **THEN** the response is `401` Problem Details with `WWW-Authenticate: Bearer`

#### Scenario: Other roles are forbidden

- **WHEN** a user with role `SELLER`, `MANAGER`, or `FINANCE` calls the report or an issue with a valid session
- **THEN** the response is `403` Problem Details and no count, issue or row is returned

#### Scenario: Static administrator token grants nothing

- **WHEN** a request carries the configured static administrator token as a Bearer credential
- **THEN** the response is `401`

#### Scenario: Access is checked before the id

- **WHEN** a user with role `MANAGER` calls `GET /api/v1/historical-load/issues/abc`
- **THEN** the response is `403`, not `400`

### Requirement: The load report is published in OpenAPI

The published OpenAPI document SHALL describe both routes with their `200` response schemas and Problem Details responses: `401` and `403` for the report; `400`, `401`, `403` and `404` for the issue. Their summaries SHALL end with "(administrators only)", their `401` description SHALL be "Administrator credentials are required" and their `403` description SHALL be "Administrator role is required".

#### Scenario: OpenAPI describes the report routes

- **WHEN** the OpenAPI document is generated
- **THEN** it holds both routes with the stated responses, summary ending and descriptions
