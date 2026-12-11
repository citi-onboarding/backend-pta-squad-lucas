Every phase ends with an explicit stop. Before each stop, explain the next phase in Portuguese and wait for the user's confirmation (AGENTS.md, TDD flow). Record the command and its output for each Red, Green and Refactor step, for the pull request.

## 1. SDD — Specification

- [x] 1.1 Write `proposal.md`, `design.md`, `specs/customer-search/spec.md`, `specs/customer-card/spec.md` and this task list, and run `pnpm exec openspec validate s2-02-customer-search --strict --no-interactive`
- [ ] 1.2 Not done: assumptions A1 to A10 in `design.md` were not confirmed by the squad lead before the Red phase, by decision of the developer, to avoid messaging the lead for every decision. They go to the pull request description, to be confirmed in the review; any change then updates the specs and the tests (A10 is currently option 1, known limit L3)
- [x] 1.3 STOP: explain cycle 1 Red in Portuguese and wait for confirmation

## 2. Cycle 1 — Portfolio scope (RN-08)

- [x] 2.1 Red: the developer writes the portfolio filter tests before any production code, in `src/app/create-app-customers.integration.test.ts` (the whole app, real sessions and PostgreSQL, like `create-app-orders.integration.test.ts`):
  - the "Search is limited to the caller's portfolio" scenarios: seller sees only their customers, never customers without a seller, other portfolios do not use up the 20 places, manager and finance see every portfolio, a `sellerId` query parameter answers `400`
  - the "Card is limited to the caller's portfolio" scenarios: own customer `200`; another seller's customer, a customer without a seller and a random UUID all `404` with the same type, title and detail; manager and finance `200`; a portfolio move changes access
  - access on both routes: `ADMIN` gets `403` and a request without a session gets `401`
  - no service unit test in this cycle: before the module exists it could only fail on a missing file, and the integration tests already prove the scope through the database query
- [x] 2.2 Run `pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-customers.integration.test.ts` and record that every test fails on its assertion (status or problem detail), not on an import or a typo
- [x] 2.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [x] 2.4 Green: start with `pnpm gen:module customers` (asked by the squad lead, to keep the standard module structure), report exactly which files it creates, and adapt them (it created `customers.schemas.ts`, `customers.service.ts` and a placeholder `customers.test.ts` holding one `it.todo`, which was deleted); then add the minimal `customers.schemas.ts`, `customers.repository.ts` (scope in every `where`, before `take`), `customers.service.ts` (scope from the role, same `404` for missing and out of scope) and `customers.router.ts`; wire `/api/v1/customers` in `src/app/create-app.ts` with `requireRole("SELLER", "MANAGER", "FINANCE")`; run the cycle 1 tests and record that they pass
- [x] 2.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [x] 2.6 Refactor: tidy names and types without changing behavior (done: one `notFound()` in the service for a missing or out-of-scope customer, and the `q` default moved from the router to the schema with `.default("")`; `serialize` untouched); run the cycle 1 tests, `pnpm typecheck`, `pnpm lint`, `pnpm test:architecture` and `pnpm test` and record that they stay green
- [x] 2.7 STOP: explain cycle 2 Red in Portuguese and wait for confirmation

## 3. Cycle 2 — Search criteria, access, order, limit and response time

- [x] 3.1 Red: the developer writes the tests for the remaining `customer-search` scenarios:
  - integration, in `src/app/create-app-customers.integration.test.ts`, expected to fail: exact code in any case (`C0091` but not `C00912`), CNPJ with punctuation, part of a CNPJ, empty list for a missing, empty, blank or 1-character `q`, complete result fields with `seller` or `null`
  - OpenAPI test (`src/modules/customers/customers.openapi.test.ts`), expected to fail: `GET /api/v1/customers` documents `q`, the result fields, `200`, `400`, `401` and `403`
  - regression guards that already pass after cycle 1 (not Red evidence): name contains in any case, fewer than 4 digits do not search CNPJs, a customer matching two criteria appears once, `400` for `q` over 100 characters, ordering by name then code with the limit of 20, and 5,000 customers searched by name, code and part of a CNPJ in under 2 seconds each (seeded before timing; only the HTTP request is timed)
  - no router test file: `200` by role, `401`, `403` and the `sellerId` parameter are covered in cycle 1, and the short-query rule is tested through the API
- [x] 3.2 Run the new tests and record that they fail for the expected reasons
- [x] 3.2a Red (added after checking Prisma): tests for `%`, `_` and `\` as plain text. `%%` lists nothing, `a_c` finds only `Beta_Cia` and `a\s` finds `Delta\Sul` fail on their assertions. `C%` does not match the code `C0091` already passes, only because there is no code criterion yet: it is a guard for the Green phase, not Red evidence. STOP so the developer can commit the Red phase
- [x] 3.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [x] 3.4 Green: escape `%`, `_` and `\` in the name and code filters; implement the search criteria, trimming, short-query rule, ordering and limit; add `customers.openapi.ts`, register it in `scripts/generate-openapi.ts` and `scripts/check-openapi.ts`, run `pnpm openapi:generate`; run the tests and record that they pass
- [ ] 3.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation (not done this way: the developer gave the Refactor instructions directly, without that explanation first)
- [x] 3.6 Refactor: keep the query building readable (one `OR`, one place for the 2-character, 4-digit, 100-character and 20-result constants); run the cycle 1 and 2 tests and `pnpm typecheck` and record that they stay green
- [x] 3.7 STOP: explain cycle 3 Red in Portuguese and wait for confirmation
- [x] 3.8 Characterization tests added before the final review, in `src/app/create-app-customers.integration.test.ts`; they passed at once because the code already existed, so they are not Red evidence: results for exactly 2 characters; the seller scope when searching by code and by CNPJ digits; 100 characters accepted, with the limit applied after trimming; `BLOCKED`, `INACTIVE` and `PROSPECT` customers in the results; spaces at the ends of `q`; `_` and `\` as plain text in the code filter (60 of 60 passing with `TZ=UTC`)

## 4. Cycle 3 — Card content

- [x] 4.1 Red: the developer writes the tests for the remaining `customer-card` scenarios, all through the real API (no service unit test: before the service takes a clock it would only break the typecheck):
  - integration, in `src/app/create-app-customers.integration.test.ts`, with a fixed clock: identity, `seller` and `erpSellerName` for a linked and an unlinked customer (whole body); open and overdue amounts apart with paid excluded; due date decides over stored status, with the available credit unchanged by the split; due today is open; the Recife day at `2026-12-05T01:30:00Z`; negative available credit; no receivables; overdue list content and order; new order availability for `SELLER`, `MANAGER` and `FINANCE` by status; `risk` is `null`
  - OpenAPI test (`src/modules/customers/customers.openapi.test.ts`): `GET /api/v1/customers/{id}` documents `200`, `400`, `401`, `403` and `404`, with `risk` as `null`
  - guard that already passes: `400` for a non-UUID `id` (portfolio, `401`, `403` and `404` are covered in cycle 1)
  - run the integration tests with `TZ=UTC` and `TZ=America/Recife` and expect the same results
  - the tests check the values, not that `getAvailableCreditCents` is the function called: that is checked in the review
- [x] 4.2 Run the new tests and record that they fail for the expected reasons
- [ ] 4.3 STOP: explain the Green phase in Portuguese and wait for confirmation (not done this way: the developer confirmed in advance and asked for the explanation without waiting)
- [x] 4.4 Green: read the unpaid receivables with the card, compute the available credit with `getAvailableCreditCents`, split by Recife day (`customer-dates.ts`), build the overdue list, `newOrder` and `risk: null`; update `customers.openapi.ts`; run `pnpm openapi:generate`; run the tests and record that they pass
- [ ] 4.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation (not done this way: the developer confirmed in advance and asked for the explanation without waiting)
- [x] 4.6 Refactor: simplify the amount and date code without changing behavior; run every test of the module and `pnpm typecheck` and record that they stay green
- [ ] 4.7 STOP: explain the Consolidation phase in Portuguese and wait for confirmation (not done this way: the developer confirmed in advance and asked for the explanation without waiting)

## 5. Consolidation and verification

- [x] 5.1 Run `pnpm format:check`, `pnpm verify` (typecheck, lint, tests, architecture, `spec:validate`, `openapi:check`, skills check), `pnpm test:coverage`, `pnpm test:integration` and `pnpm build`, and `pnpm exec openspec validate s2-02-customer-search --strict --no-interactive` (run on the finished branch: all exit 0 except `pnpm format:check`, which fails on this Windows checkout because of CRLF line endings and passes with `--end-of-line auto`)
- [x] 5.2 Confirm that no log line written by the module contains the search text or customer data (the module writes no log line; the request log and the global error handler are outside the module, see L1)
- [x] 5.3 Write `docs/changes/s2-02-customer-search.md` from `docs/templates/change.md`, update `docs/changes/README.md`, and decide on an ADR (D8)
- [ ] 5.4 Prepare the pull request; repeat there the known limits L1 (the request log contains the search text), L2 (receivables before 2026-10-01 are missing), L3 (the name search does not fold accents; option 2 of A10 changes it if the lead asks) and L4 (a text of digits can match by name, code and CNPJ at once), that the card reads the last synchronization, and the `paid_at` versus `status` difference with `overdue-customers`
- [ ] 5.5 Ask the user for explicit confirmation before archiving the change

## 6. Review fixes

The independent review found no blocker and one important problem: `GET /api/v1/customers?q=ab%00cd` answers `500` instead of `400`. CI does not run the integration tests (`.github/workflows/ci.yml`), so they are run locally.

- [x] 6.1 Add the NUL byte rule and scenario to `specs/customer-search/spec.md`
- [x] 6.2 Red: `q=ab%00cd` and `q=%00%00` answer `400` Problem Details to a `SELLER` and a `MANAGER`, in `src/app/create-app-customers.integration.test.ts`; all four fail with `expected 500 to be 400`
- [x] 6.3 Strengthen tests that pass at once (not Red evidence): OpenAPI field names asserted on the component and response schemas; expected customer id in each mode of the response-time test; `400` for a malformed card id for `SELLER`, `MANAGER` and `FINANCE`
- [x] 6.4 Documents: scope list in `proposal.md`; D1, the open question on zero and negative amounts and the NUL byte observation in `design.md`
- [x] 6.5 STOP so the developer can commit phase 1
- [x] 6.6 Green (phase 2): reject a NUL byte in `q` with `400` and record that the tests pass
- [x] 6.7 Run the integration tests with `TZ=UTC` and again with `TZ=Pacific/Kiritimati` (UTC+14). The zone of the development machine has the same offset as Recife, so a run in it would not expose a bug that uses the server time instead of Recife time (66 of 66 in both; the UTC+14 run was made from PowerShell, because Git Bash did not pass that `TZ` value to Node)
- [x] 6.8 Final checks on the finished branch, recorded in `docs/changes/s2-02-customer-search.md`
- [ ] 6.9 STOP so the developer can commit the Green phase and the documents

## 7. Correction review fixes

- [x] 7.1 SDD: record D9 (the service accepts only the three reading roles) and correct the `/sync/status` access statement in `design.md`
- [x] 7.2 Red: write `src/modules/customers/customers.service.test.ts` with a fake repository: an `ADMIN` reader gets `403` from the search and the card, and the repository is never called; `SELLER`, `MANAGER` and `FINANCE` keep their scope. Run it and record the failure
- [x] 7.3 Green: replace the default scope with an explicit role mapping that refuses any other role, and rerun the module tests
- [x] 7.4 Refactor: review the change and rerun the module unit and integration tests
- [x] 7.5 Consolidation: run format, verify, coverage, build, the customers integration tests and strict OpenSpec validation, and update `docs/changes/s2-02-customer-search.md`

## 8. Prefix search of the code and the CNPJ

Correction requested by the client in a meeting; it replaces the exact code and the CNPJ "contains" from 4 digits (A5, D2, L4). It was implemented with its tests in one run, as recorded in `docs/changes/s2-02-search-by-prefix.md`, and this section brings the specification in line with the code.

- [x] 8.1 SDD: rewrite the "Search criteria" requirement and its scenarios in `specs/customer-search/spec.md` (code starts with, CNPJ starts with from 2 digits, CNPJ text rule, union of the criteria); update the scenarios and the response-time wording that mentioned the old rules; update D2, D3, A5 and L4 in `design.md` and the first bullet, the capability line and the known limits in `proposal.md`
- [x] 8.2 Tests written with the code, not Red evidence: in `src/modules/customers/customers.service.test.ts`, the `cnpjPrefix` of each text (`55`, `55.7`, `55.794.120/0001-00`, `55 7` and `55-7` are prefixes; `5.`, `C009`, `Loja 24h`, `24h`, `..`, `55_7`, `55%7` and `55,7` are not); in `src/app/create-app-customers.integration.test.ts`, code prefix in both cases, complete code, middle of a code, CNPJ prefix with and without punctuation, middle and end of a CNPJ, fewer than 2 digits, text with letters, union of the criteria, a seller inside the portfolio, the limit of 20 for a code and a CNPJ prefix, and `%` and `_` as plain text; in `src/modules/customers/customers.openapi.test.ts`, the summary and the `q` description
  - Characterization test, not Red evidence (it passed at once, as the code already existed): `does not compare the text %j with CNPJs` (`55,7` and `55_7` find nothing for a CNPJ `55794120000100`) in `src/app/create-app-customers.integration.test.ts`; the CNPJs of the 20-limit test were also made 14 digits long
- [x] 8.3 Code: `startsWith` for the code and the CNPJ in `customers.repository.ts`; `cnpjPrefixOf` in `customers.service.ts`; `SEARCH_RULES.minCnpjDigits` removed from `customers.schemas.ts`; `openapi.json` regenerated
- [x] 8.4 Run `pnpm test:integration` and `pnpm verify`, and record the results in `docs/changes/s2-02-search-by-prefix.md`

## 9. Search from 1 character

Correction requested by the client after the prefix search: the minimum drops from 2 to 1 character, for the name, the code and the CNPJ digits (A4, A5, D2). Only an empty trimmed text lists the scope. The earlier tasks stay as they were recorded.

- [x] 9.1 SDD: update `specs/customer-search/spec.md` (CNPJ text from 1 digit; a 1-character text is searched; scenarios for a letter, a digit, spaces, and `%`, `_` and `\` alone; "Fewer than 2 digits" and "A one-character query returns nothing" replaced), `design.md` (D2, A4, A5) and `proposal.md`
- [x] 9.2 Red: the developer adjusts and writes the tests, in `src/app/create-app-customers.integration.test.ts`, `src/modules/customers/customers.service.test.ts` and `src/modules/customers/customers.openapi.test.ts`; run only those files and record the command and the failing output
  - Red, 2026-12-09: `pnpm exec vitest run src/modules/customers/customers.service.test.ts src/modules/customers/customers.openapi.test.ts` gave `14 failed | 30 passed` (a text of 1 character never reached the repository, `5` and `5.` gave no CNPJ prefix, and the `q` description said `(at least 2)`); `pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-customers.integration.test.ts` gave `7 failed | 101 passed` (a letter, a digit, `%`, `_` and `\` alone returned `[]` instead of the customers, all on assertions). The tests for a single space and for text without digits passed at once (characterization, not Red evidence)
- [x] 9.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [x] 9.4 Green: `SEARCH_RULES.minQueryLength` becomes 1; run `pnpm openapi:generate` and the same test files, and record that they pass
  - Green, 2026-12-09: only `minQueryLength: 1` changed in `customers.schemas.ts`, plus `openapi.json` regenerated; the service logic needed no change. The unit and OpenAPI files gave `44 passed`, and the integration file `108 passed`. The first integration run had 1 failure, a test data error (the backslash row lost its backslashes in the string literals), fixed in the test, not in the code
- [x] 9.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [x] 9.6 Refactor: remove what the new minimum makes useless without changing behavior; rerun the same files
  - Refactor, 2026-12-09: removed the branch `text.length < minQueryLength` of `customers.service.ts` (unreachable: an empty text returns before it and any other text has at least 1 character) and rewrote the `200` description of `GET /api/v1/customers`; `openapi.json` regenerated; the unit and OpenAPI files gave `44 passed` and the integration file `108 passed`
- [x] 9.7 Consolidation: update `docs/changes/s2-02-search-by-prefix.md`, run `pnpm verify` and `pnpm test:integration`, and record the results
  - Consolidation, 2026-12-09: `pnpm verify` exit 0 (1192 unit tests, 3 architecture tests, 31 OpenSpec items); `pnpm test:integration` exit 0 (35 files, 678 tests)
