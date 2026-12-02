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
- [ ] 5.3 Refactor with all tests green and record the evidence.

## 6. Cycle 5 — Endpoint, upload, errors, and the not-read record (spec: access, upload contract, unreadable files, provider failures, model availability, nothing saved)

- [ ] 6.1 Red: the developer writes router tests (Supertest, simulated model) and a database integration test covering: `401` and `403` before any model call, static token granting nothing, `400` for a missing or extra file, `413` over 10 MiB (and exactly 10 MiB accepted), `422` for an image named `.pdf`, a text file, and an empty file with the exact message and one record each, `422` for a PDF rejected by the provider with reason `unreadable_pdf`, `503` only after the file check (including an unreadable file still `422` and recorded), `504`, `502` for provider failure and exhausted turns, no provider message in any `detail`, the record holding only its allowed columns, no record on any other failure, and no business data changed. Run them and record the failing output.
- [ ] 6.2 Green: add the `UnreadDocument` model and the additive migration `20261202120000_s2_03_unread_documents`; implement `triage.router.ts` with the upload limits and the administrator guard, the service that orchestrates the checks and maps outcomes to Problem Details, the Anthropic client adapter, and the wiring in `src/app/create-app.ts`.
- [ ] 6.3 Refactor with all tests green and record the evidence.

## 7. Cycle 6 — Contract and privacy (spec: secrets and personal data, OpenAPI)

- [ ] 7.1 Red: the developer writes tests that assert the OpenAPI document lists `POST /api/v1/triage` with the multipart body and the statuses `200`, `400`, `401`, `403`, `413`, `422`, `502`, `503`, and `504`; that an invalid result schema becomes `502`; and that sentinel text, CNPJ, name, filename, fake key, and model answer never appear in captured logs, responses, headers, or the OpenAPI document. Run them and record the failing output.
- [ ] 7.2 Green: add the OpenAPI registration, regenerate `openapi.json` with the repository script, and fix any leak the tests reveal.
- [ ] 7.3 Refactor with all tests green and record the evidence.

## 8. Consolidation and Verification

- [ ] 8.1 Run `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration` (database behavior changed), `pnpm exec openspec validate add-document-triage-agent --strict --no-interactive`, and `pnpm build`, and record the real output. Run `pnpm test:container` as well, because a migration was added.
- [ ] 8.2 Run `citi-close-change`: create `docs/changes/add-document-triage-agent.md` from `docs/templates/change.md`, and evaluate the ADR. An ADR in `docs/adr/` is expected, because the agent architecture (provider and native PDF, deterministic customer confirmation, read-only tools, provider data transfer) is cross-cutting and hard to reverse. The later ADR that chooses the production model after the 18 test PDFs is separate and out of this change.
- [ ] 8.3 Run `citi-review-change` and `citi-prepare-pr`, including the privacy risk of sending documents to the provider in the pull request description for the requirement owner.
- [ ] 8.4 Obtain explicit user confirmation immediately before archiving the change.
