Every phase ends with an explicit stop. Before each stop, explain the next phase in Portuguese and wait for the user's confirmation (AGENTS.md, TDD flow). Record the command and its output for each Red, Green, and Refactor step, for the pull request. Integration tests run with `pnpm exec vitest run --config vitest.integration.config.ts <file>`.

## 1. SDD — Specification

- [x] 1.1 Read AGENTS.md, `openspec/config.yaml`, the `document-triage` spec, the archived change `2026-12-04-add-document-triage-agent`, ADR 0012, the `src/modules/triage` module, the money columns of `prisma/schema.prisma`, `src/shared/config/env.ts`, and the sync run list (`erp-sync` spec)
- [x] 1.2 Write `proposal.md`, `design.md`, `specs/agent-run-log/spec.md`, `specs/document-triage/spec.md`, and this task list, and run `pnpm spec:validate`
- [x] 1.3 Put assumptions A1 to A6 of `design.md` to the user and record the answers; update the specs first if any answer changes a scenario (A1 to A6 accepted as written on 2026-12-08; no scenario changed)
- [x] 1.4 STOP: the developer commits the specification; explain cycle 1 Red in Portuguese and wait for confirmation (specification committed as `4ba0443`; the user asked for the cycle 1 Red phase)

## 2. Cycle 1 — Agent loop: two invalid answers and token usage

- [x] 2.1 Red: the developer writes the tests before any production code:
  - `src/modules/triage/triage.agent.test.ts`: "Two invalid answers in a row" (model called exactly 2 times, `TriageAgentError` `invalid_answer`), "Invalid answers separated by a tool call" (`200` after 4 turns), "Invalid answer is retried" and "Turns exhausted" kept green
  - `src/modules/triage/triage.anthropic-client.test.ts`: `usage` read from each answer, missing or invalid `usage` gives zeros without failing, provider failures surface as the typed provider failure of design D6 with no provider message
- [x] 2.2 Run `pnpm exec vitest run src/modules/triage/triage.agent.test.ts src/modules/triage/triage.anthropic-client.test.ts` and record that each new test fails on its assertion, not on an import or setup error (2 files, 93 tests: 16 failed, 77 passed. Baseline before the new tests: 75 of 75. Of 18 new tests, 16 fail on assertions: 4 agent tests because a second invalid answer is retried instead of ending in `invalid_answer`, 7 because the model answer has no `usage`, 5 because the adapter throws a plain `Error` instead of `ProviderFailedError`. 2 are guards that already pass: "Invalid answers separated by a tool call" and the never-two-in-a-row "Turns exhausted". `pnpm typecheck` and eslint on both files exit 0)
- [x] 2.3 STOP: explain the Green phase in Portuguese and wait for confirmation (Green explained in Portuguese after Red; the user confirmed it)
- [x] 2.4 Green: add the invalid-answer flag and the `invalid_answer` code to the loop (design D7); add `usage` to `ModelResponse` and read it in the adapter with Zod (design D3); add the typed provider failure; run the cycle 1 tests and record that they pass (design D3 updated first so `usage` is optional in `ModelResponse` and always filled by the adapter, `pnpm spec:validate` 29 of 29; `pnpm exec vitest run src/modules/triage/triage.agent.test.ts src/modules/triage/triage.anthropic-client.test.ts`: 2 files, 93 of 93 passed; `pnpm exec vitest run src/modules/triage --exclude '**/*.integration.test.ts'`: 8 files, 235 of 235; `pnpm typecheck` exit 0. Three tests that contradicted the accepted spec were updated with the user's permission, and the router test of the exhausted turns was renamed to the `invalid_answer` cause)
- [x] 2.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation (not held as a separate stop: the user asked for Green and Refactor in one step)
- [x] 2.6 Refactor without changing behavior; run the triage unit tests and `pnpm typecheck` and record that they stay green (the unseen `unexpectedResponse` message replaced by `ProviderFailedError` in the adapter, its comments and one comment in the service tidied; cycle 1 93 of 93, triage unit 235 of 235, `pnpm test` 60 files and 742 of 742, `pnpm test:architecture` 3 of 3, triage integration tests 3 files and 61 of 61, typecheck exit 0, eslint and `prettier --check --end-of-line auto` on the changed files exit 0, `pnpm spec:validate` 29 of 29)
- [x] 2.7 STOP: explain cycle 2 Red in Portuguese and wait for confirmation (cycle 1 committed as `5352913`; cycle 2 Red explained in Portuguese and confirmed by the user)

## 3. Cycle 2 — Recording a run (service, prices, privacy)

- [x] 3.1 Red: the developer writes the tests with an in-memory `AgentRunRecorder`, a scripted model, an injected clock, and a captured logger (a new `src/modules/triage/triage.service.test.ts`, or the existing router tests if they already drive the service): (service scenarios in the new `src/modules/triage/triage-run-log.test.ts`, as the user asked, in place of `triage.service.test.ts`; HTTP scenarios, including the restored exhausted-turns `502`, appended to `triage.router.test.ts`; price settings appended to `env.test.ts`; no existing test changed. Only types were added so the tests compile: `AgentRunEntry` and `AgentRunRecorder` in `triage.agent-runs.repository.ts`, and the unused options `agentRuns`, `prices` (`TokenPrices`) and `now` of the service)
  - every scenario of "Every run of the triage agent is recorded" (one entry per result, none for `422 not_a_pdf` and `503`)
  - "Content of a run entry", "Tools called and tools refused are recorded" (order, duplicates, invalid arguments, refused name cut to 64 code points), "Tokens are summed across the run"
  - "Estimated cost from configured prices" (exact product, `null` without one price, `0` prices)
  - "A run entry holds no document content" (sentinel text, CNPJ, name, and tool arguments absent from the entry; refused name absent from logs and shown as `unknown`)
  - "Failing to record a run never changes the triage answer" (same status and body, one warning with the status only)
  - `src/shared/config/env.test.ts`: both price settings optional, empty means unset, `3.5`, `-1`, `abc`, and `1000001` stop the startup with an error naming the setting and not containing the value
- [x] 3.2 Run the new tests and record that they fail on their assertions (`pnpm exec vitest run src/modules/triage/triage-run-log.test.ts src/modules/triage/triage.router.test.ts src/shared/config/env.test.ts`: 3 files, 133 tests, 49 failed, 84 passed. Of 57 new tests, 49 fail on assertions: 31 because no run entry is recorded, 5 because no save is attempted and no warning is logged, 5 because the price settings are not read, 8 because a malformed price is accepted. 8 are guards that already pass: requests that never reach the agent record nothing. The 76 tests that existed still pass; `pnpm test`: 799 tests, only these 49 fail; typecheck, eslint and `prettier --check --end-of-line auto` on the changed files exit 0)
- [x] 3.3 STOP: explain the Green phase in Portuguese and wait for confirmation (Green explained in Portuguese after Red; the user confirmed it and decided that the save gets a short timeout)
- [x] 3.4 Green: add the `AgentRunRecorder` port, the run facts collected by the service wrappers (design D2), the outcome mapping of design D6, the cost computation (design D4), `recordRun` with its `try/catch` (design D10), the clock option, and the two settings in `env.ts` and `.env.example` (design D5); run the cycle 2 tests and record that they pass (design D10 and three `agent-run-log` scenarios on a save that does not finish were written first, `pnpm spec:validate` 29 of 29; recording, cost, mapping and settings made the 133 tests of the three files pass; then 5 timeout tests were added, 4 failing on assertions because the answer stayed pending, 1 a guard; after the 2-second bound the three files pass 138 of 138. `TokenPrices` and the run facts are now in `triage-run-log.ts`; `DEFAULT_TIMEOUT_MS` is exported by the agent)
- [x] 3.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation (not held as a separate stop: the user asked for Green and Refactor in one step)
- [x] 3.6 Refactor without changing behavior; run the triage unit tests, the environment tests, and `pnpm typecheck` and record that they stay green (run facts, cost, outcome mapping and the bounded save moved from the service to `triage-run-log.ts`, with one import of the new test adjusted; cycle 2 138 of 138, triage unit 9 files and 284 of 284, `pnpm test` 61 files and 804 of 804, `pnpm test:coverage` 804 of 804, `pnpm test:architecture` 3 of 3, triage integration 3 files and 61 of 61, typecheck and `pnpm build` exit 0, eslint and `prettier --check --end-of-line auto` on the changed files exit 0, `pnpm spec:validate` 29 of 29. `pnpm openapi:check` fails in this checkout only because `openapi.json` has CRLF line endings; the same comparison ignoring them passes)
- [ ] 3.7 STOP: explain cycle 3 Red in Portuguese and wait for confirmation

## 4. Cycle 3 — Storage of the run entry

- [ ] 4.1 Red: the developer writes the integration tests with PostgreSQL:
  - `src/modules/triage/triage.agent-runs.repository.integration.test.ts`: an entry round-trips with every field, `null` document type and `null` cost, text arrays in order, and a cost above 2^31
  - `src/app/create-app-triage.integration.test.ts`: the `document-triage` delta scenarios "Successful triage stores nothing", "Failed triage stores no result", "Two invalid answers in a row", "Model too slow", and "Provider unavailable" (one run entry and no other record; a run that ends at the time limit may write its entry just after the response, so wait for it)
  - the same file: with both price settings in the environment, a stored run has the expected cost, which proves they reach the service
- [ ] 4.2 Run the new integration tests and record that they fail on their assertions
- [ ] 4.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [ ] 4.4 Green: add the `AgentRun` model and enums to `prisma/schema.prisma`, create the additive migration `<timestamp>_s3_05_agent_runs` (design D9) without touching applied migrations, implement `triage.agent-runs.repository.ts`, and wire it and the two prices of the environment in `src/app/create-app.ts`; run the cycle 3 tests and record that they pass
- [ ] 4.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [ ] 4.6 Refactor without changing behavior; run the cycle 3 tests, the existing triage integration tests, and `pnpm typecheck` and record that they stay green
- [ ] 4.7 STOP: explain cycle 4 Red in Portuguese and wait for confirmation

## 5. Cycle 4 — Administrator history

- [ ] 5.1 Red: the developer writes the tests:
  - `src/app/create-app-triage.integration.test.ts` (or a new `create-app-triage-runs.integration.test.ts`): every scenario of "Only administrators read the run history" (`401` with `WWW-Authenticate: Bearer`, `403` for `SELLER`, `MANAGER`, and `FINANCE`, static token `401`, `403` before `400`), "Run history content, order, and limit", and "Average cost per document" with runs arranged directly in the database
  - `src/modules/triage/triage.openapi.test.ts`: "Contract lists the route and its statuses" for `GET /api/v1/triage/runs`
- [ ] 5.2 Run the new tests and record that they fail on their assertions
- [ ] 5.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [ ] 5.4 Green: add the query and response Zod schemas, the repository reads (list and exact average, design D8), the `GET /runs` route with the injected `adminGuard`, the OpenAPI registration, and run `pnpm openapi:generate`; run the cycle 4 tests and record that they pass
- [ ] 5.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [ ] 5.6 Refactor without changing behavior; run every triage test, `pnpm typecheck`, and `pnpm openapi:check` and record that they stay green

## 6. Consolidation and verification

- [ ] 6.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, `pnpm test:integration` (database behavior changed), and `pnpm test:container` (a migration is added), and record the results
- [ ] 6.2 Run `pnpm spec:validate` and record that it passes
- [ ] 6.3 Write `docs/changes/s3-05-agent-run-log.md` from `docs/templates/change.md`, and evaluate the ADR of design D11 with `citi-close-change` (expected: `docs/adr/0016-*.md` from `docs/templates/adr.md`, and the indexes updated)
- [ ] 6.4 STOP: ask for explicit confirmation immediately before archiving the change
