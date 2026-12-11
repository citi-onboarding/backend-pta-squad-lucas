---
change_id: s3-10-history-load-report
date: 2026-12-10
status: in-progress
owners: [João]
tags: [historical-load, data, report, admin, f12, rn-16, rn-09, s3-10]
related_adrs: [ADR-0021, ADR-0006]
openspec_change: openspec/changes/archive/2026-12-10-s3-10-history-load-report/
---

# Historical load report for administrators

## Objective

The historical load (S1-07) printed its per-file numbers only in the terminal and kept only the key of each problem row, so the administrator could not see what it did. This change persists a summary per file and run, keeps the outcome and original row of each issue, and serves the report of the latest run and the detail of each issue to administrators (F12, RN-16, RN-09).

## Change made

- **Storage (cycle 1):** model `LoadFileSummary` (`load_file_summaries`), enum `LoadIssueOutcome`, and the nullable columns `outcome` and `row_payload` (`json`, which keeps the column order of the spreadsheet; `jsonb` would reorder it) on `load_issues`, in the additive migration `20261210120000_s3_10_load_file_summaries`. One `CHECK` per count names the violated column.
- **Pipeline (cycle 2):** `data/pipeline/load_history.py` counts corrected rows (a loaded row with at least one correction, or a customer with at least one ERP divergence) and corrections by type (each type at most once per row) through `FileAccount.record_loaded`; `run_pipeline` calls `record_file_summary` for the three files after the issues, in the same transaction; `upsert_issue` writes `outcome` and `row_payload` on insert and on conflict, so issues recorded before this change are filled when the load runs again. The terminal line gains `corrigidas=N`. `--dry-run` writes nothing.
- **API (cycle 3):** module `src/modules/historical-load` (Zod schemas, Prisma repository, service, router, OpenAPI registration) mounted at `/api/v1/historical-load` with `requireRole("ADMIN")`. The service groups the issues of the latest run by problem type and outcome; within one problem type, outcomes are ordered `PENDING`, `DISCARDED`, `ERP_PREVAILED`, empty last (decided by the user on 2026-12-10). `openapi.json` regenerated.

## Resulting behavior

- Each load run that writes to the database records three summaries (read, loaded, corrected, discarded, pending, corrections by type), keyed by its run id; running again adds a new set and never doubles the numbers shown.
- `GET /api/v1/historical-load/report` returns the latest run (`runId`, `recordedAt`) and one entry per file ordered by name, with the five counts, `correctionsByType` ordered by count then type, and `issueGroups` (problem type, outcome, count, issues with id, row number and key).
- Issues of older runs not found again by the latest run are not shown. With no run recorded, the response is `{ "run": null, "files": [] }`.
- `GET /api/v1/historical-load/issues/{id}` returns the issue with its original row in the column order of the spreadsheet (`row`, `null` for issues recorded before this change); `400` for an id that is not a UUID, `404` for an unknown id.
- Only `ADMIN` reads both routes: `401` without a valid session (static administrator token included), `403` for `SELLER`, `MANAGER` and `FINANCE`, checked before the id. Original rows are never logged.

## Impact

- **API:** two new administrator routes; no existing route changes. `openapi.json` gains 555 lines and loses none.
- **Database:** one additive migration (new table, new enum, two nullable columns). No applied migration changed.
- **Data pipeline:** writes a fourth table and two more columns (ADR-0021 extends the invariant of ADR-0006). The terminal output gains the corrected count.
- **Operations:** the report stays empty until the load runs again after deploy; that run also fills `outcome` and `row_payload` of the issues already stored.
- **Security and privacy:** original rows hold customer names, CNPJs and amounts; they are returned only to `ADMIN` and never logged.
- **Web:** the screen is a separate change in the frontend repository (`s3-10-web-history-load-report`).

## Validations executed

Run on 2026-12-10, Linux, Node 22.22.1, branch `S3-10-history-load-report` at `3c5ac5f`, again after the column-order cycle (tasks section 5) and again after the final review (tasks section 7), with the same results except where noted.

- `pnpm format:check` → exit 0.
- `pnpm verify` → exit 0: typecheck, lint, `Tests 1337 passed (1337)`, architecture `3 passed (3)`, `Totals: 37 passed, 0 failed (37 items)`, OpenAPI check and skills check.
- `pnpm test:coverage` → `Test Files 72 passed (72)`, `Tests 1337 passed (1337)`; all files 97.91% statements, 95.6% branches, 98.68% functions, 97.84% lines.
- `pnpm build` → exit 0.
- `pnpm test:integration` → `Test Files 39 passed (39)`, `Tests 772 passed (772)`; after the column-order cycle, `Tests 774 passed (774)`.
- `pnpm test:container` → "Production container smoke test passed." (the migration applies in the production image).
- `data/.venv/bin/python -m pytest data/tests -q` → `169 passed`; after the final review, `176 passed`.
- After the final review: `pnpm test:integration` again `Tests 774 passed (774)`; `pnpm test:container` not rerun, since no migration, image or delivery change happened after its last run.
- End-to-end with a disposable PostgreSQL, the three real spreadsheets and an ERP catalog built from them (two customers with a simulated ERP credit limit, to show RN-09): the load ran twice and printed the same block both times: Clientes `lidas=139 | carregadas=120 | corrigidas=2 | descartadas=16 | pendentes=3`, Pedidos `15359 | 15329 | 777 | 30 | 0`, títulos `8313 | 8216 | 364 | 43 | 54`, all `[OK]`. The database held two runs of three summaries each, and no issue without outcome. As `ADMIN`, the report returned the second run with the same numbers, `correctionsByType` (Pedidos `customer_resolved_by_name` 428, `product_resolved_by_description` 361; títulos `status_reconciled_from_payment_date` 358, `reconciled_with_reversal_entry` 6; Clientes `erp_override_credit_limit` 2) and the issue groups; the detail of row 415 of `titulos.csv` returned `missing_customer_id`, `PENDING` and the whole row, in the CSV header order after the column-order cycle. As `MANAGER`, both routes returned `403`; the id `abc` returned `400`.

## Related artifacts

- Proposal: `openspec/changes/archive/2026-12-10-s3-10-history-load-report/proposal.md`
- Specifications: `openspec/changes/archive/2026-12-10-s3-10-history-load-report/specs/historical-load-report/spec.md`, `openspec/changes/archive/2026-12-10-s3-10-history-load-report/specs/historical-load-storage/spec.md`
- Design: `openspec/changes/archive/2026-12-10-s3-10-history-load-report/design.md`
- Tasks: `openspec/changes/archive/2026-12-10-s3-10-history-load-report/tasks.md`
- ADRs: ADR-0021 (this change), ADR-0006 (pipeline it extends)

## Usage

Run the load against the database as before (`data/.venv/bin/python -m data.pipeline.load_history --database-url <url>`); then, signed in as an administrator, call `GET /api/v1/historical-load/report` and `GET /api/v1/historical-load/issues/{id}`. The web screen "Carga do histórico" consumes both.

## Implementation notes

- `row_payload` is `json`, not `jsonb`: the end-to-end check showed `jsonb` returning the columns in PostgreSQL's key order, so a short extra cycle (tasks section 5) kept the spreadsheet order. `json` cannot be indexed or compared, which nothing here needs.
- The `serialize` helper of the router is the same copy found in ten module routers; extracting it is a separate change across modules.
- The response requires `runId` to be a UUID; the pipeline creates it with `uuid.uuid4()` and `PostgresHistoryStore` refuses a given run id that is not a UUID (design D7).
- A run whose counts do not add up for a file (`read = loaded + discarded + pending`) stops with `UnbalancedLoadError` before anything is written, so a wrong summary is never reported (design D7).
- `row_payload` repeats the original row that `resolution` already held as text, so each recorded row is stored twice; ADR-0021 accepts it to keep the older column untouched.
- Summaries of every run are kept; there is no retention rule.
