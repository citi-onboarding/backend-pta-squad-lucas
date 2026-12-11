---
title: ADR-0021
status: proposed
date: 2026-12-10
owners:
  - João
tags:
  - data
  - etl
  - historical-load
  - postgresql
supersedes: null
superseded_by: null
---

# 0021: The historical load records a per-run file summary and the original row of each issue

## Context

ADR-0006 made the Python pipeline under `data/` the only writer of the historical tables and listed, as an invariant, that it writes to exactly three of them: `historical_order_items`, `historical_receivables` and `load_issues`. The per-file accounting it requires (`read = loaded + discarded + pending`) was only printed in the terminal, and `load_issues` kept the row key, not the row.

F12 (S3-10) asks for an administrator report of the load: the numbers of each spreadsheet, the problems grouped by type, and the original row and reason of each problem (RN-16, RN-09). Running the load again must not double the numbers. The numbers and rows therefore have to be persisted by the pipeline and read by the Node.js API, which turns them into a data contract between the two runtimes.

## Decision

The historical load also writes, in the same transaction as the other historical tables:

- `load_file_summaries`: one row per run id and source file with the counts read, loaded, corrected, discarded and pending, and `corrections_by_type` (correction type to number of loaded rows). Unique `(run_id, source_file)`, upserted on conflict; one `CHECK` per count that it is not negative. A run never changes the summaries of an earlier run.
- Two nullable columns of `load_issues`: `outcome` (`LoadIssueOutcome`: `PENDING`, `DISCARDED`, `ERP_PREVAILED`) and `row_payload` (`json`, the original row as column name to text or null in the column order of the spreadsheet), written on insert and on conflict.

Invariants future changes must preserve, in addition to those of ADR-0006:

- The pipeline writes to four historical tables: the three of ADR-0006 and `load_file_summaries`. It still never writes to ERP-owned tables.
- The report reads only the latest run: the run whose summaries have the greatest `created_at`, ties broken by `run_id` descending. Issues not found again by the latest run are not shown.
- `run_id` is a UUID created by the pipeline; the API contract requires it.
- `--dry-run` writes nothing.
- `raw_value` and `resolution` of `load_issues` keep their S1-07 meaning; nothing new reads them.

## Consequences

### Positive

- The administrator sees what the terminal printed, per run, without access to the server.
- The numbers cannot double: a new run adds a new summary and the report reads only the latest.
- The original row and the outcome have explicit columns, so the API contract does not depend on the shape of the `resolution` text.

### Negative

- Two more column sets must stay aligned between `prisma/schema.prisma` and the SQL of `PostgresHistoryStore`; the PostgreSQL tests of the pipeline apply the Prisma migrations to catch a mismatch.
- Summaries of every run are kept; there is no retention rule yet.
- Existing deployments show an empty report until the load runs once more after the migration.

## Alternatives considered

### A run table with summaries as children

Would also hold start and end times and a failure status. Not selected: a failed run already leaves nothing because of the single transaction, and no behavior needs a second table and a foreign key.

### Computing the numbers from `load_issues` at read time

Not possible: loaded and corrected rows are not in `load_issues`, and read is not derivable from it.

### Reading the original row and outcome from `resolution`

No migration on `load_issues`, but the API would parse a text whose shape depends on the outcome. Not selected.

## References

- ADR-0006 (historical data ingestion pipeline), whose list of written tables this ADR extends
- OpenSpec change `openspec/changes/archive/2026-12-10-s3-10-history-load-report/` (design D1 to D3)
- Change summary `docs/changes/s3-10-history-load-report.md`
- Business rules `RN-09` and `RN-16` in the DistriLux PRD
