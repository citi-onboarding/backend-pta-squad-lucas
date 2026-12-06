## 1. SDD — Specification and Planning

- [x] 1.1 Create the planning artifacts (`proposal.md`, `design.md`, `specs/contract-proposal/spec.md`, `specs/contract-registration/spec.md`, `specs/document-triage/spec.md`, and `tasks.md`) from the S3-04 brief, the PRD (US-020, RN-10, RN-11, RN-19), ADR 0007, ADR 0012, and a reading of the six sample contracts.
- [x] 1.2 Run `pnpm exec openspec validate s3-04-triage-contract-proposal --strict --no-interactive` and fix every finding. Result on 2026-12-06: "Change 's3-04-triage-contract-proposal' is valid"; the artifacts were formatted with Prettier.
- [ ] 1.3 Owner reviews the artifacts, in particular the corrected automatic-renewal assumption (Palmares CF-2026-005 states automatic renewal, D14) and open questions Q1 to Q10 of `design.md`. Any change goes into the artifacts first (`openspec-update-change`). No test or production code is written before this review.

Every cycle below follows the strict Red-Green-Refactor flow of `AGENTS.md`: the developer writes the tests first, the narrowest test runs first, each phase change waits for the owner's confirmation after an explanation in Portuguese, and no production code exists without a test that requires it. Tests use a simulated model; the real provider is never called. Expected values come from the answer key of `contract-proposal`.

## 2. Cycle 1 — Shared contract days and deadline rule (design D6; specs: notice deadline, registration dates)

- [ ] 2.1 Red: the developer writes `src/shared/contracts/contract-days.test.ts` for `noticeDeadline` (2026-12-09 − 15 = 2026-11-24; 2027-02-28 − 60 = 2026-12-30; month and year boundaries), `formatDay`, `toStoredDay` (UTC midnight for a calendar day, the same under `TZ=UTC` and `TZ=America/Recife`), and the moved `recifeDay`, `storedDay`, and `wholeDaysBetween`. Run it and record the failing output.
- [ ] 2.2 Green: create `src/shared/contracts/contract-days.ts`, move the helpers from `src/modules/contracts/contract-dates.ts`, and point the contracts module at it; delete the old file only after its tests moved and pass.
- [ ] 2.3 Refactor: `contract-status.ts` and `contracts.service.ts` use `noticeDeadline` instead of their own `subDays`. The existing contract tests stay unchanged and green; run `pnpm test:architecture`.

## 3. Cycle 2 — Written dates and number words (spec: written dates are converted by code)

- [ ] 3.1 Red: the developer writes `src/modules/triage/triage-contract-proposal.test.ts` for the date conversion: "1º de novembro de 2025", "1° ...", "primeiro de março de 2026", "quinze de janeiro de dois mil e vinte e seis", "quatorze"/"catorze", "31/10/2026", "31.10.2026", "31-10-2026", accents and upper case ignored, "Recife, 10 de dezembro de 2025." inside words, and not converted for "31 de fevereiro de 2027", two dates in one text, a two-digit year, no date, and empty text; plus the number-word conversion used by days, months, and years. Run it and record the failing output.
- [ ] 3.2 Green: implement the minimal pure date and number-word functions in `triage-contract-proposal.ts`.
- [ ] 3.3 Refactor with all tests green and record the evidence.

## 4. Cycle 3 — Term, notice days, and amounts (specs: end date of a term in months; notice days; number, payment terms, and minimum volume)

- [ ] 4.1 Red: the developer writes tests for `endDateFromTerm` (2025-12-10 + 12 → 2026-12-09; 2026-03-01 + 12 → 2027-02-28; 2026-01-31 + 1 → 2026-02-28; 2028-02-29 + 12 → 2029-02-28; years as 12 months), term texts in digits and words, "365 dias" not converted, notice texts ("15 (quinze) dias", "trinta dias", "1 (um) mês" not converted), and amounts ("R$ 35.000,00 (trinta e cinco mil reais)" → 3500000, "35.000,00", words only not converted), and payment-terms trimming. Run them and record the failing output.
- [ ] 4.2 Green: implement the term, notice, and amount functions, with the term rule only in `endDateFromTerm`.
- [ ] 4.3 Refactor with all tests green and record the evidence.

## 5. Cycle 4 — Proposal assembly, amendments, and warnings (specs: amendment rule, automatic renewal, warnings, answer key)

- [ ] 5.1 Red: the developer writes tests that build a proposal from a reading and a given customer decision: the six sample readings against the answer key (Palmares `autoRenew` true), Surubim with its amendment and the `amendment_applied` warnings, two amendments ordered by signing date, an amendment order that cannot be told, a later amendment that changes only the volume, an unconvertible amendment end, Ipojuca's `end_date_from_term` and `start_date_from_signing` warnings, `missing` and `end_before_start`, the stated end winning over a term, warning order, and the notice deadline coming from the shared rule. Run them and record the failing output.
- [ ] 5.2 Green: implement the amendment resolution, the warnings, and the proposal assembly using `noticeDeadline` from `src/shared`.
- [ ] 5.3 Refactor with all tests green and record the evidence.

## 6. Cycle 5 — Contract proposal in the triage result (specs: proposal shape, copied as written, customer of the proposal, untrusted content, never saved, logs; document-triage result)

- [ ] 6.1 Red: the developer writes agent and service tests with a scripted simulated model: `contractProposal` present for `contract` and `null` for `order` and `other` (even when the model sends a reading), a `contract` answer without a reading retried with corrective feedback, text limits enforced, the proposal's customer decided from the contracting party's CNPJ only (confirmed although the DistriLux CNPJ is also read) and limited by the seller portfolio, an instruction written in a field kept as text with no effect, the four tools unchanged, nothing stored, no proposal value in any log, and the result schema and OpenAPI test for the new field. Router and integration tests that compare the whole `200` body expect `contractProposal`. Run them and record the failing output.
- [ ] 6.2 Green: extend the final-answer schema, the prompt (copy exactly as written, CONTRATANTE only, never compute), the agent result, `triageResultSchema`, and `triage.openapi.ts`; run `pnpm openapi:check` to see it fail, then `pnpm openapi:generate`.
- [ ] 6.3 Refactor with all tests green and record the evidence.

## 7. Cycle 6 — Contract registration (spec: contract-registration)

- [ ] 7.1 Red: the developer writes (a) router tests with a stand-in guard and service: `201` with the list-entry shape, `400` for an extra field, a missing field, wrong types, blank number, impossible date, end before start, out-of-range numbers, and invalid JSON, `404`, `409`, `500` for a broken response, and the guard running before validation; (b) service tests with an in-memory repository and a pinned clock: Ipojuca `NOTIFY_BY` with `daysUntilDeadline` 2 on 2026-11-22, Palmares deadline 2026-12-30 with `autoRenew` true, the Recife late-evening case under `TZ=UTC`, dates written at UTC midnight, number trimmed; (c) a database integration test for the repository: create, read back the same calendar days, unique violation mapped to a conflict, and two concurrent creations giving one row; (d) an application test with the real session guard: `401` anonymous, `403` for `SELLER`, `FINANCE`, and `ADMIN` (also with an invalid body), `201` for `MANAGER`, `409` for a seeded number, the new contract present in `GET /api/v1/contracts`, and no body value in logs; (e) the OpenAPI contract test for `POST /api/v1/contracts`. Run them and record the failing output.
- [ ] 7.2 Green: add the body schema, the create method of the repository, the service method with the shared list-entry mapping, the route under the existing `managerGuard`, and the OpenAPI registration; regenerate `openapi.json` with `pnpm openapi:generate`.
- [ ] 7.3 Refactor with all tests green and record the evidence.

## 8. Consolidation

- [ ] 8.1 Run the gates in CI order and record the output: `pnpm format:check`, `pnpm verify` (typecheck, lint, unit tests, architecture tests, `openspec validate --all --strict`, `pnpm openapi:check`, skills check), `pnpm test:coverage`, `pnpm test:integration` (database behavior changes), and `pnpm build`.
- [ ] 8.2 Write the ADR for the shared contract days and the term rule (design D4 and D6) from `docs/templates/adr.md`, and update `docs/adr/README.md`.
- [ ] 8.3 Complete `docs/changes/s3-04-triage-contract-proposal.md` from `docs/templates/change.md` with the real validation output, and update `docs/changes/README.md`.
- [ ] 8.4 Record for the pull request description: the corrected automatic-renewal assumption (Palmares), the open questions and their defaults, and that the six samples are already seeded (saving them answers `409`).
- [ ] 8.5 Run `pnpm exec openspec validate s3-04-triage-contract-proposal --strict --no-interactive`. Archive only after explicit owner confirmation given immediately before archiving.
