## ADDED Requirements

### Requirement: Load run summaries are stored per run and file

The system SHALL store a load summary identified by its run id and source file, with the counts read, loaded, corrected, discarded and pending as non-negative integers, the number of rows per correction type, and the time it was recorded, so that one run has at most one summary per file and a new run never changes the summaries of an earlier run.

#### Scenario: Same run and file is stored once

- **WHEN** a summary for the same run id and source file is saved twice
- **THEN** exactly one summary exists for that run and file, with the counts of the second save

#### Scenario: A new run keeps the earlier summaries

- **WHEN** summaries of a second run are saved for the same three files
- **THEN** six summaries exist, three per run

#### Scenario: Corrections by type are kept

- **WHEN** a summary is saved with `customer_resolved_by_name` 3 and `status_reconciled_from_payment_date` 1
- **THEN** reading it returns the same types and counts

#### Scenario: Negative count is rejected

- **WHEN** a summary with a negative count is saved
- **THEN** the save is rejected

### Requirement: Load issues keep their outcome and original row

The system SHALL store, for each load issue, an optional outcome of `PENDING`, `DISCARDED` or `ERP_PREVAILED` and an optional original row, kept as the column names with their text or empty values in the column order of the spreadsheet row, and SHALL keep issues recorded before these fields existed valid with both empty.

#### Scenario: Issue with outcome and row

- **WHEN** a discarded issue is recorded with its original row
- **THEN** reading it returns outcome `DISCARDED` and the same row

#### Scenario: Column order of the row is kept

- **WHEN** an issue is recorded with a row whose columns are `id_titulo`, `id_cliente`, `num_pedido`, `valor`
- **THEN** reading it returns the columns in that same order

#### Scenario: Unknown outcome is rejected

- **WHEN** an issue is saved with an outcome other than `PENDING`, `DISCARDED` or `ERP_PREVAILED`
- **THEN** the save is rejected

#### Scenario: Older issue stays valid

- **WHEN** an issue is stored without outcome and original row
- **THEN** it is stored with both empty
