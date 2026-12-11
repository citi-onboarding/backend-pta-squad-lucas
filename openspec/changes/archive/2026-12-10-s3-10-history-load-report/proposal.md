## Why

The historical load (S1-07) cleans the old spreadsheets and records every pending row, discard and ERP divergence in `load_issues`, but the per-file totals (read, loaded, discarded, pending) only appear in the terminal and are lost when it closes, and `load_issues` keeps only a key of the row, not the row itself. The administrator therefore cannot see what the load did. F12 (Should) asks for a report: one card per file with its numbers and the problems grouped by type, and the original row and reason of each problem (RN-16, RN-09).

## What Changes

- The load records one summary per source file and per run: read, loaded, corrected, discarded and pending rows, tied to the run id. A new run adds a new summary; recording the same run and file again replaces it, so the counts never double.
- The summary also keeps, per file, how many loaded rows carry each correction type (for example a customer resolved by name or a receivable status reconciled from its payment date), as the prototype shows under "Correções e descartes por tipo de problema".
- The load counts a new number per file, **corrected**: loaded rows that carry at least one recorded correction (orders and receivables) or at least one ERP divergence (customers). It is printed in the terminal next to the existing four numbers. `read = loaded + discarded + pending` still holds; corrected is a part of loaded.
- Each load issue keeps its outcome (`PENDING`, `DISCARDED`, `ERP_PREVAILED`) and the whole original row in two new columns. The existing key (`raw_value`) and `resolution` stay as they are.
- New `GET /api/v1/historical-load/report` for administrators: the latest run, one entry per file with its five numbers and its corrections by type, and the issues of that run grouped by problem type and outcome.
- New `GET /api/v1/historical-load/issues/{id}` for administrators: one issue with its file, row number, problem type, outcome, key and original row.
- `SELLER`, `MANAGER` and `FINANCE` receive `403`; a request without a session receives `401`.
- The new routes and schemas are registered in OpenAPI and `openapi.json` is regenerated.

### In scope

- The summary table and the two issue columns (one additive migration), the summary and the new columns written by the PostgreSQL load, the corrected count, the terminal line, both routes and their contract, and tests for each scenario (Python and TypeScript).

### Out of scope (non-goals)

- Running the load from the API or from the web, scheduling it, or any change to how rows are cleaned, matched, discarded or counted beyond the new corrected count.
- Resolving, editing, approving or hiding an issue; filters, search, pagination or export in the report.
- History of past runs in the report (only the latest run is shown), comparing runs, or deleting old summaries and issues.
- Filling the new columns for issues recorded before this change; they are filled when the load runs again.
- Recording a summary in `--dry-run` mode, which does not write to the database.
- The web screen (tracked in the frontend repository).

## Capabilities

### New Capabilities

- `historical-load-report`: The per-file summary that each load run records (including the corrected count), the administrator report of the latest run with issues grouped by problem type, and the detail of one issue with its original row and reason.

### Modified Capabilities

- `historical-load-storage`: Stores the per-run, per-file summary without duplicates, and stores each load issue's outcome and original row.

## Impact

- **API:** new `GET /api/v1/historical-load/report` (`200`, `401`, `403`) and `GET /api/v1/historical-load/issues/{id}` (`200`, `400`, `401`, `403`, `404`). No existing route changes. `openapi.json` is regenerated.
- **Database:** one additive migration creates `load_file_summaries` and the `LoadIssueOutcome` enum, and adds the nullable columns `outcome` and `row_payload` to `load_issues`. No applied migration is touched; existing rows stay valid.
- **Data pipeline:** `data/pipeline/load_history.py` writes the summary and the new issue columns in the same transaction as the load, counts corrected rows and prints them. `--dry-run` keeps writing nothing.
- **Security and privacy:** the original rows hold customer names, CNPJs and amounts from the spreadsheets; they are returned only to `ADMIN` and never logged.
- **Observability:** no new log lines. The terminal report gains the corrected count.
- **Operations:** the report stays empty until the load runs again after deploy, because existing runs have no summary. Production must run the load once more.
- **Business:** the administrator sees what the load read, corrected, discarded and left pending, and why, without asking a developer for the terminal output.
- **Documentation:** `docs/changes/s3-10-history-load-report.md` before archiving; the design evaluates whether an ADR is needed.
