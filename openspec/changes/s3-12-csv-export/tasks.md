By agreement with the project owner for this change, the three TDD phases run in one execution without a stop between them. The evidence is still required: record the command and its real output for Red, Green and Refactor. Integration tests run with `pnpm exec vitest run --config vitest.integration.config.ts <file>`.

## 1. SDD — Specification

- [x] 1.1 Read AGENTS.md, the workflow skills, the customers module, the order tracking code, the role guards in `create-app.ts`, ADR-0007 and ADR-0015, and the web status labels
- [x] 1.2 Check that the requested access rules match what the customer search and "My orders" do (they match: customers `SELLER`, `MANAGER`, `FINANCE`; orders `SELLER`, `MANAGER`)
- [x] 1.3 Write `proposal.md`, `design.md`, `specs/list-export/spec.md` and this task list, and run `pnpm exec openspec validate s3-12-csv-export --strict --no-interactive`

## 2. Red

- [x] 2.1 The developer writes the tests before any production code: `src/shared/csv/csv.test.ts` (separator, quoting, BOM, CRLF, formula guard, reais, Recife date, file name), `src/app/create-app-customer-export.integration.test.ts` and `src/app/create-app-order-export.integration.test.ts` (access, scope, filters, limit, headers, values), and the export paths in the OpenAPI tests
- [x] 2.2 Run the new tests and record that they fail on their assertions, not on setup (unit and OpenAPI: the first run failed to import the missing `csv.js` and `csv-response.js`, a wrong reason, so signature-only skeletons were added; then 40 of 40 CSV tests and 6 of 6 export OpenAPI tests failed on assertions. Integration: 46 tests, 38 failed on assertions, mostly `expected 400 to be 200` because `/export` fell into the `/:id` route; 8 passed as guards already covered by the existing routes: `401` and `403` on both exports, and `400` for `sellerId`, `cursor` and an unknown status)

## 3. Green

- [x] 3.1 Add the CSV helper and the CSV response helper in `src/shared`, the label tables, the export services, the two routes and the OpenAPI paths; inject the clock into `OrderTrackingService`
- [x] 3.2 Run `pnpm openapi:generate` and the new tests, and record that they pass (unit and OpenAPI 59 of 59; integration 46 of 46)

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the new tests and the existing customer and order tracking integration tests, and record that they stay green (one search path in `CustomersService` for the list and the export; the read-one-beyond rule in `cutAtExportLimit` and `CSV_EXPORT_READ_LIMIT` with unit tests; unit tests of `src/shared/csv`, `src/shared/http/csv-response` and the customers and orders modules 148 of 148; export, customer search and "My orders" integration files 193 of 193; typecheck and eslint exit 0)

## 5. Consolidation

- [x] 5.1 Run `pnpm exec prettier --check --end-of-line auto` on the changed files, `pnpm verify`, `pnpm openapi:check` and `pnpm test:integration`, and record the output (prettier clean; `pnpm verify` exit 0 with 1338 tests, 3 architecture tests and spec validation 37 of 37; `pnpm test:coverage` 98.08% statements; `pnpm test:integration` 775 of 775 in 39 files; `pnpm build` exit 0)
- [x] 5.2 Confirm that the new code writes no log line (no logger or console call in the new files)
- [x] 5.3 Write `docs/changes/s3-12-csv-export.md` from `docs/templates/change.md`, update `docs/changes/README.md`, and record the ADR as `Not applicable` with the reason in design D8
- [ ] 5.4 Ask the user for explicit confirmation before archiving the change

## 6. Second version: Excel `.xlsx` in place of CSV

Sections 1 to 5 record the CSV version. The author of the idea asked for `.xlsx` on 2026-12-09, pending confirmation by the squad manager; the same TDD agreement holds (three phases in one run, real evidence).

- [x] 6.1 Read the dependency rules (`CONTRIBUTING.md`, `pnpm-workspace.yaml`, `docs/adr/README.md`) and compare candidate libraries; the author chose `exceljs` 4.4.0
- [x] 6.2 Install `exceljs@4.4.0 --save-exact`, run `pnpm audit`, apply the `overrides` of design D10 and audit again (39 findings before, 41 after the install, 39 after the overrides; no ignored build script)
- [x] 6.3 Update `proposal.md`, `design.md`, `specs/list-export/spec.md` and this task list, write ADR-0021, and run `pnpm exec openspec validate s3-12-csv-export --strict --no-interactive`
- [x] 6.4 Red: the developer rewrites the tests for `.xlsx` before production code, reading the file back with `exceljs`: `src/shared/spreadsheet/spreadsheet.test.ts`, `src/shared/http/spreadsheet-response.test.ts`, both export integration files and the export OpenAPI tests; run them and record that they fail on their assertions
- [x] 6.5 Green: add the spreadsheet helper, the response and OpenAPI helpers, the module columns and the routes; regenerate `openapi.json`; run the same tests and record that they pass
- [x] 6.6 Refactor: remove `src/shared/csv/`, the CSV response and OpenAPI helpers and their tests; rerun the tests, typecheck and lint
- [x] 6.7 Consolidation: `pnpm verify`, `pnpm test:integration`, `pnpm test:coverage`, `pnpm build`, prettier on the changed files, strict validation; update `docs/changes/s3-12-csv-export.md` and the indexes
