## Context

See `proposal.md` for the motivation. The current state that shapes the approach:

- `data/pipeline/load_history.py` builds one `FileAccount` per source file (`read_count`, `loaded_count`, `discarded_count`, `pending_count`, with `is_balanced`) inside `audit_customers_sheet`, `process_orders_sheet` and `process_receivables_csv`. `run_pipeline` writes the loaded records and the issues through a `HistoryStore` protocol (`InMemoryHistoryStore` for tests and `--dry-run`, `PostgresHistoryStore` for the database) and returns a `PipelineSummary`; `print_report` prints the accounts. The PostgreSQL path commits once, after `run_pipeline`.
- `PostgresHistoryStore` creates one `run_id` (UUID) per run. `upsert_issue` writes `load_issues` with `ON CONFLICT (source_file, row_number, problem_type)` and overwrites `run_id`, so every issue found again by a run carries that run's id. It writes `raw_value` with the row key (`LoadIssueRecord.raw_key`) and `resolution` as JSON text: the row itself for a pending issue, `{"outcome", "row"}` otherwise. `field` is never written. The original row comes from `_safe_payload` (every column name with its text value or `None`).
- Order items and receivables carry `corrections: list[str]` (for example `customer_resolved_by_name`, `product_resolved_by_description`, the receivable status normalization, `reconciled_with_reversal_entry`). Customers are not stored; their divergences become `erp_prevailed` issues, one per divergent field.
- The tables come from Prisma migrations (`prisma/schema.prisma`, model `LoadIssue`); `src/shared/database/historical-load-storage.integration.test.ts` covers their constraints, and `data/tests/test_load_history_postgres.py` applies the Prisma migrations to a disposable PostgreSQL before testing the store.
- Administrator-only routes are mounted with `requireRole("ADMIN")` in `src/app/create-app.ts` (`erp-sync`, `user-administration`, `triage/runs`); responses go through a `serialize` helper that answers `500` when a value breaks its own schema.

## Goals / Non-Goals

**Goals:**

- Persist what the terminal prints, per run and per file, in the same transaction as the load, without doubling on a new run.
- Keep the original row and the outcome of each issue in explicit columns, readable without parsing `resolution`.
- One new backend module that reads only the load tables, with no import from other modules.
- One additive migration.

**Non-Goals:**

- Changing the cleaning, matching, discarding or counting rules of S1-07 other than adding the corrected count.
- Removing `raw_value` or `resolution`, or backfilling the new columns of older issues.
- A run table with start and end times or a failure status; a failed run leaves nothing because of the single transaction.

## Decisions

### D1: A summary table keyed by run and file

New model `LoadFileSummary` (`load_file_summaries`): `id` UUID, `runId` (`run_id`), `sourceFile` (`source_file`), `readCount`, `loadedCount`, `correctedCount`, `discardedCount`, `pendingCount` (integers, `*_count`), `correctionsByType` (`corrections_by_type`, JSONB object from correction type to row count, default `{}`), `createdAt` (`created_at`). Unique `(run_id, source_file)`; index on `created_at`. The migration adds a `CHECK` that every count is `>= 0` (Prisma does not express checks; the migration SQL does). The load writes with `ON CONFLICT (run_id, source_file) DO UPDATE` so recording the same run and file again replaces the counts.

**Latest run:** the `run_id` of the summary with the greatest `created_at`, ties broken by `run_id` descending. The three summaries of one run are written in the same transaction, so they share the transaction time when `created_at` defaults to `now()`.

Alternative rejected: a `load_runs` table with the summaries as children. It adds a second table and a foreign key for no behavior this change needs; the run id already groups the rows.

Corrections by type are a JSONB object in the summary instead of a child table: they are written and read only with their summary, and the report reads at most three per run.

Alternative rejected: counting from `load_issues` at read time. Loaded and corrected are not in that table, and read is not derivable from it.

### D2: Outcome and original row as new columns of `load_issues`

Enum `LoadIssueOutcome` (`PENDING`, `DISCARDED`, `ERP_PREVAILED`) and two nullable columns: `outcome LoadIssueOutcome` and `row_payload JSON`. `row_payload` is `json`, not `jsonb`, because `jsonb` reorders the keys and the detail must show the columns in the order of the spreadsheet (found in the end-to-end check on 2026-12-10; the migration was not applied anywhere yet, so it is corrected in place). The load maps `pending`, `discarded` and `erp_prevailed` to the enum and writes `_safe_payload(row)` to `row_payload`, also on conflict. Issues recorded before this change keep both empty; the report shows only the latest run, which has them once the load runs again.

Alternative rejected: reading the row and outcome from `resolution`. It is text whose shape depends on the outcome, so the API contract would depend on an improvised format. `raw_value` and `resolution` are kept as written today so nothing that reads them breaks.

### D3: Pipeline changes

- `FileAccount` gains `corrected_count` (default 0). `is_balanced` does not change.
- `process_orders_sheet` and `process_receivables_csv` add 1 for each loaded record whose `corrections` is not empty. `audit_customers_sheet` adds 1 for each kept customer with at least one divergence.
- `FileAccount` gains `corrections_by_type: dict[str, int]`. Each loaded order item and receivable adds 1 per distinct code in its `corrections`; each kept customer adds 1 per distinct divergence reason (`erp_override_*`). Today's codes: `customer_resolved_by_name`, `product_resolved_by_description`, `status_reconciled_from_payment_date`, `reconciled_with_reversal_entry`.
- `HistoryStore` gains `record_file_summary(account: FileAccount) -> None`. `run_pipeline` calls it for the three accounts after writing the issues. `InMemoryHistoryStore` keeps the latest account per file (so the in-memory store stays testable); `PostgresHistoryStore` upserts into `load_file_summaries` with its `run_id`.
- `--dry-run` keeps using `InMemoryHistoryStore`, so nothing reaches the database.
- `print_report` prints `corrigidas=<n>` between `carregadas` and `descartadas`.

### D4: Backend module `historical-load`

`src/modules/historical-load/` with `historical-load.schemas.ts` (Zod for the id parameter and both responses), `historical-load.repository.ts` (Prisma: latest run, summaries of a run, issues of a run, one issue), `historical-load.service.ts` (orchestrates and groups; receives the repository interface), `historical-load.router.ts` and `historical-load.openapi.ts`. Mounted at `/api/v1/historical-load` in `create-app.ts` with `adminGuard: requireRole("ADMIN")` applied to both routes before the id is parsed.

Grouping is pure code in the service: issues of the latest run are grouped by `(sourceFile, problemType, outcome)`, groups ordered by problem type then outcome (`PENDING`, `DISCARDED`, `ERP_PREVAILED`, empty last: what needs action comes first; decided by the user on 2026-12-10), issues by row number. Files are ordered by source file name. Issues of a file with no summary in that run are not shown.

### D5: Contract

`GET /api/v1/historical-load/report` → `200`:

```json
{
  "run": { "runId": "uuid", "recordedAt": "2026-12-09T21:00:00.000Z" },
  "files": [
    {
      "sourceFile": "titulos.csv",
      "readCount": 8313,
      "loadedCount": 8216,
      "correctedCount": 364,
      "discardedCount": 43,
      "pendingCount": 54,
      "correctionsByType": [
        { "correctionType": "customer_resolved_by_name", "count": 300 },
        { "correctionType": "status_reconciled_from_payment_date", "count": 64 }
      ],
      "issueGroups": [
        {
          "problemType": "missing_customer_id",
          "outcome": "PENDING",
          "count": 36,
          "issues": [{ "id": "uuid", "rowNumber": 415, "key": "894362" }]
        }
      ]
    }
  ]
}
```

With no summary: `{ "run": null, "files": [] }`. `outcome` and `key` may be `null`.

`GET /api/v1/historical-load/issues/{id}` → `200`:

```json
{
  "id": "uuid",
  "runId": "uuid",
  "sourceFile": "titulos.csv",
  "rowNumber": 415,
  "problemType": "missing_customer_id",
  "outcome": "PENDING",
  "key": "894362",
  "row": {
    "id_titulo": "894362",
    "id_cliente": null,
    "num_pedido": "40718",
    "...": "..."
  }
}
```

`row` is `null` for older issues. `400` when `id` is not a UUID, `404` when it does not exist. Every response is validated before it is sent (`serialize`).

`correctionsByType` is ordered by count descending, then by type. The problem type and the correction type are returned as the codes the load records; the web turns it into Portuguese text. Keeping text out of the API avoids coupling the API to the screen language.

### D6: ADR

First evaluated as not needed. Reevaluated in `citi-close-change` (task 6.3): the load now writes a fourth table, which changes the invariant of ADR-0006 that it writes only the historical tables and issues, so ADR-0023 records the per-run file summary, the issue outcome and original row, and the UUID run id. The user approved it on 2026-12-10.

### D7: Guards found in the final review

The final code review (2026-12-10) found two invariants that were only conventions; both now stop the run before anything is written, under the user's authorization of 2026-12-10 to decide by recommendation:

- **Balance.** `run_pipeline` raises `UnbalancedLoadError`, naming the files, when a file's read count is not loaded + discarded + pending, before any write. A summary that does not add up would otherwise be reported as true. The terminal's `DESBALANCEADO` mark stays for other callers of `print_report`.
- **UUID run id.** `PostgresHistoryStore` refuses a run id that is not a UUID. The report reads run ids as UUIDs, so one stray id would turn `GET /report` into a `500` for every administrator.

## Risks / Trade-offs

- **Empty report after deploy.** Existing runs have no summary. Mitigation: the proposal and the PR state that production must run the load once more; the web shows an explicit empty state.
- **Personal data in the original row.** Spreadsheet rows hold customer names, CNPJs and amounts. They are returned only to `ADMIN`, never logged, and already lived in `resolution`.
- **Python and Prisma must agree on column names.** The PostgreSQL test of the pipeline applies the Prisma migrations before writing, so a mismatch fails there.
- **`created_at` ties between runs** are practically impossible (one run per command) and are broken deterministically by `run_id`.
- **Report size.** About 150 issues per run today; the whole report fits in one response. Pagination stays out of scope.
