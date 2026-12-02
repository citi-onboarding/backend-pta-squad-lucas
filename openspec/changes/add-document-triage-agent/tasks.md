## 1. SDD — Specification and Planning

- [x] 1.1 Create the planning artifacts (`proposal.md`, `specs/document-triage/spec.md`, `design.md`, and `tasks.md`) from the task S2-03 brief and the owner decisions.
- [x] 1.2 Run `pnpm exec openspec validate add-document-triage-agent --strict --no-interactive` and fix every finding.
- [ ] 1.3 Owner reviews the artifacts, including the "Assumptions awaiting owner review" section of `design.md`; update the artifacts first if anything changes (`openspec-update-change`). No code or test is written before this review.

Every cycle below follows the strict Red-Green-Refactor flow of `AGENTS.md`: the developer writes the tests first, a person confirms each phase change after a Portuguese explanation, the narrowest test runs first, and no production code exists without a test that requires it. Tests use a simulated model; the real provider is never called.

## 2. Cycle 1 — Environment variables (spec: model availability, secrets)

- [x] 2.1 Red (already written): the tests in `src/shared/config/env.test.ts` for optional `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` (absent, present, empty string read as not configured). Re-run them and record the failing output.
- [x] 2.2 Green: add both variables as optional to `src/shared/config/env.ts`, with empty values read as `undefined` and both keys always present on the parsed object. Confirm `.env.example` lists both variables empty with the backend-only comment and that `.env` is ignored by git.
- [x] 2.3 Refactor dispensed by the owner: the Green was one small helper plus two optional fields, with no duplication or unclear name to clean up. Reran `pnpm exec vitest run src/shared/config/env.test.ts`.

## 3. Cycle 2 — Customer decision rules (spec: single CNPJ, person chooses, not found, options)

- [x] 3.1 Red: the developer writes unit tests for the pure customer-decision rules with an in-memory customer lookup: normalization of formatted CNPJs, check-digit validation, duplicates counted once, one CNPJ with one customer (`confirmed`), one CNPJ with several customers, two or more valid CNPJs (never confirmed, even with a single match), invalid check digits counting as no CNPJ, name search without CNPJ (single match never confirmed, case-insensitive containment without accent folding), blank name, `not_found` with empty options, at most 10 options ordered by name then ERP code, and a model claim that never confirms. Run them and record the failing output.
- [x] 3.2 Green: implement the minimal decision function and the CNPJ helpers in `src/modules/triage` until those tests pass.
- [x] 3.3 Refactor dispensed by the owner: each function does one thing with a clear name and there is no duplication to remove. Possible future requirement: customer options are ordered by plain character comparison (so results are identical on every machine); if end users expect human alphabetical order with accents, that must become a new requirement in the spec first.

## 4. Cycle 3 — Read-only tools (spec: the agent can only read)

- [x] 4.1 Red: the developer writes tests for `find_customer`, `list_receivables`, `list_products`, and `list_contracts` against an in-memory read-only repository: Zod validation of inputs, at most 20 records, stable order, raw fields only, error result for invalid arguments and for an unknown tool name, and exactly four tools offered. Run them and record the failing output.
- [x] 4.2 Green: implement `triage.tools.ts` and the read-only repository interface; add the Prisma implementation with a database integration test for ordering and the 20-record cut.
- [x] 4.3 Refactor dispensed by the owner: the structure is clean and has no duplication; the only loose end is the placement of one small error class, which does not justify a cycle. The compiler-level read-only hardening is recorded as a known limitation in design.md.

## 5. Cycle 4 — Agent loop with a simulated model (spec: result, untrusted content, turns, steps, time limit)

- [x] 5.1 Red: the developer writes `triage.agent.test.ts` with a scripted simulated model covering: valid answer on the first turn; tool calls followed by an answer; invalid answer retried with corrective feedback; turns exhausted at 6 and never a 7th call; classification as `order`, `contract`, and `other` with a reason; the Escada discount request shown only as a note with no effect; an injected instruction that the model obeys but cannot change the customer outcome; steps listing one read, one query per tool call in order, and the conclusions; no computed credit, overdue, or contract status in the result; deadline of 60 seconds counted across turns with no call after it fires. Run them and record the failing output.
- [x] 5.2 Green: implement `triage.agent.ts` and `triage.prompt.ts` with the model client as an injected interface, until those tests pass.
- [x] 5.3 Refactor dispensed by the owner: every part has one clear role and there is no duplication. Extracting `executeToolCalls` from `runLoop` is better done after the adapter and the router exist, when the final shape is known.

## 6. Cycle 5 — Endpoint, upload, errors, and the not-read record (spec: access, upload contract, unreadable files, provider failures, model availability, nothing saved)

- [x] 6.1 Red: the developer writes, with a simulated model and a simulated SDK (the real provider is never called and no API key is needed): (a) router tests (Supertest) covering `401` and `403` before any model call, `400` for a missing, extra, misnamed, or non-multipart file, `413` over 10 MiB (exactly 10 MiB accepted, and `413` winning over `422` and `503`), `422` for an image named `.pdf`, a text file, and an empty file with the exact message and one record each, a PDF accepted by its signature whatever its declared type, `422` with reason `unreadable_pdf` for a PDF rejected by the provider, `422` still returned when saving the record fails, `503` only after the file check, `504`, `502` for provider failure, exhausted turns, a database failure inside a tool, and a result that breaks the response schema, no provider or database message in any `detail`, nothing recorded on any other failure, and logs that carry only status, duration, turns, and tool names; (b) adapter tests with a simulated SDK covering request translation (model, system text, PDF document block, tools, tool results), the abort signal passed through, `maxRetries` equal to 0, translation of the response, error classification (a `400` about an unreadable PDF becomes a document rejection and every other failure a generic provider failure), and the key or any provider message never leaking into the thrown error; (c) a database integration test for the not-read table (exact columns, enum, foreign key) and for its repository; (d) a test with the real application, session guard, and database (`401`, `403`, static token granting nothing, `422` recorded with the requesting user, `503`, `200`, nothing else saved, no key in responses); (e) the OpenAPI contract test for `POST /api/v1/triage` with its multipart body and the statuses `200`, `400`, `401`, `403`, `413`, `422`, `502`, `503`, and `504`. Run them and record the failing output.
- [x] 6.2 Green: add the `UnreadDocument` model and the additive migration `20261202120000_s2_03_unread_documents`; implement `triage.router.ts` with the upload limits and the administrator guard, the service that orchestrates the checks and maps outcomes to Problem Details, the Anthropic client adapter, and the wiring in `src/app/create-app.ts`.
- [x] 6.3 Refactor with all tests green and record the evidence.

## 7. Cycle 6 — Contract and privacy (spec: secrets and personal data, OpenAPI)

- [x] 7.1 Red: the OpenAPI contract test and the privacy tests (no key, content, filename, CNPJ, name, or provider message in responses or logs; a result that breaks its schema becoming `502`) were written in task 6.1 at the owner's request, so their Red evidence is recorded there. In this cycle the developer only adds a test for anything the sweep finds missing, such as a header that carries a secret or a log field that carries content, and runs `pnpm openapi:check` to prove the committed `openapi.json` is out of date before regenerating it. Sweep result: one gap, the service logged tool names written by the model. Red: the test "never logs a tool name that the model invented" failed with the name in the log line. `pnpm openapi:check` passes: the committed `openapi.json` is already regenerated (task 6.2).
- [x] 7.2 Green: add the OpenAPI registration, regenerate `openapi.json` with the repository script, and fix any leak the tests reveal. The service now logs a tool name only when it is one of the offered tools, otherwise `unknown`. No other leak found.
- [ ] 7.3 Refactor with all tests green and record the evidence.

## 8. Consolidation and Verification

- [ ] 8.1 Run `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration` (database behavior changed), `pnpm exec openspec validate add-document-triage-agent --strict --no-interactive`, and `pnpm build`, and record the real output. Run `pnpm test:container` as well, because a migration was added.
- [ ] 8.2 Run `citi-close-change`: create `docs/changes/add-document-triage-agent.md` from `docs/templates/change.md`, and evaluate the ADR. An ADR in `docs/adr/` is expected, because the agent architecture (provider and native PDF, deterministic customer confirmation, read-only tools, provider data transfer) is cross-cutting and hard to reverse. The later ADR that chooses the production model after the 18 test PDFs is separate and out of this change.
- [ ] 8.3 Run `citi-review-change` and `citi-prepare-pr`, including the privacy risk of sending documents to the provider in the pull request description for the requirement owner.
- [ ] 8.4 Obtain explicit user confirmation immediately before archiving the change.
