Every phase ends with an explicit stop. Before each stop, explain the next phase in Portuguese and wait for the user's confirmation (AGENTS.md, TDD flow). Record the command and its output for each Red, Green, and Refactor step, for the pull request. Integration tests run with `pnpm exec vitest run --config vitest.integration.config.ts <file>`. Python tests run with `data/.venv/bin/python -m pytest <file>` from the repository root.

## 1. SDD — Specification

- [x] 1.1 Read AGENTS.md, `openspec/config.yaml`, the `historical-load-storage` spec, the unarchived change `s1-07-history-load`, `data/pipeline/load_history.py` and its tests, the `LoadIssue` model, and the administrator routes of `src/app/create-app.ts`
- [x] 1.2 Write `proposal.md`, `design.md`, `specs/historical-load-report/spec.md`, `specs/historical-load-storage/spec.md`, and this task list, and run `pnpm spec:validate`
- [ ] 1.3 STOP: the user reviews the specification and the contract of design D5 (shared with the web change); the developer commits the specification; explain cycle 1 Red in Portuguese and wait for confirmation

## 2. Cycle 1 — Storage of summaries and issue fields

- [ ] 2.1 Red: the developer writes the tests before any production code, appended to `src/shared/database/historical-load-storage.integration.test.ts`: every scenario of "Load run summaries are stored per run and file" and "Load issues keep their outcome and original row"
- [ ] 2.2 Run the new tests and record that each fails on its assertion, not on setup
- [ ] 2.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [ ] 2.4 Green: add `LoadFileSummary`, `LoadIssueOutcome` and the two `LoadIssue` columns to `prisma/schema.prisma`, write one additive migration with the non-negative `CHECK`, regenerate the client, and record that the cycle 1 tests pass
- [ ] 2.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [ ] 2.6 Refactor without changing behavior; rerun the cycle 1 tests and `pnpm typecheck`
- [ ] 2.7 STOP: explain cycle 2 Red in Portuguese and wait for confirmation

## 3. Cycle 2 — The load records the summary, corrected rows and issue fields

- [ ] 3.1 Red: the developer writes the tests before any production code:
  - `data/tests/test_load_history.py`: "Corrected rows are counted" (order item resolved by description, row without corrections, customer with one or more divergences counted once, corrections counted by type once per row), the balance kept, the in-memory store receiving one summary per file, and the terminal line with `corrigidas`
  - `data/tests/test_load_history_postgres.py`: "A run records one summary per file" (five counts equal to the accounts), "Running again does not double the numbers" (latest run equals the first; older summaries kept), "Dry run records nothing", the issue `outcome` and `row_payload` written for pending, discarded and ERP-prevailed issues, and the summary absent when the transaction is rolled back
- [ ] 3.2 Run the new tests and record that each fails on its assertion
- [ ] 3.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [ ] 3.4 Green: implement design D3 and the issue columns of design D2 in `data/pipeline/load_history.py`; record that the cycle 2 tests and the whole `data/tests` suite pass
- [ ] 3.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [ ] 3.6 Refactor without changing behavior; rerun `data/tests`
- [ ] 3.7 STOP: explain cycle 3 Red in Portuguese and wait for confirmation

## 4. Cycle 3 — Report and issue routes

- [ ] 4.1 Red: the developer writes the tests before any production code:
  - `src/modules/historical-load/historical-load.service.test.ts` with an in-memory repository: latest run chosen, files ordered, grouping by problem type and outcome, corrections by type ordered by count then type, issues ordered by row, older issues hidden, ERP divergences as a group, no run gives `{ run: null, files: [] }`, issue found and not found
  - `src/modules/historical-load/historical-load.router.test.ts`: `200` shapes, `400` malformed id, `404` unknown id, `401`, `403` for `SELLER`, `MANAGER`, `FINANCE`, `403` before `400`, static administrator token gives `401`
  - `src/modules/historical-load/historical-load.repository.integration.test.ts` and an app integration test with PostgreSQL: two runs recorded, report of the latest, issue detail with `row`, older issue with empty `outcome` and `row`
  - `src/modules/historical-load/historical-load.openapi.test.ts`: both routes, responses, summary ending and descriptions
- [ ] 4.2 Run the new tests and record that each fails on its assertion
- [ ] 4.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [ ] 4.4 Green: implement design D4 and D5, mount the router in `create-app.ts`, regenerate `openapi.json`; record that the cycle 3 tests pass
- [ ] 4.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [ ] 4.6 Refactor without changing behavior; rerun the module tests, `pnpm test:architecture` and `pnpm typecheck`

## 5. Consolidation

- [ ] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, `pnpm test:integration`, `pnpm test:container` (migration changed) and the whole `data/tests` suite; record the results
- [ ] 5.2 Run the load against a local database with the three spreadsheets twice; record the terminal output and the report response, and confirm the numbers match and do not double
- [ ] 5.3 Write `docs/changes/s3-10-history-load-report.md` from `docs/templates/change.md` and reevaluate design D6 (ADR)
- [ ] 5.4 STOP: obtain explicit confirmation immediately before archiving the change
