---
change_id: s3-04-triage-contract-proposal
date: 2026-12-06
status: in-progress
owners: []
tags: [triage, contracts, ai-agent, f20, s3-04, us-020, rn-10, rn-11, rn-19]
related_adrs: [ADR-0007, ADR-0012]
openspec_change: openspec/changes/s3-04-triage-contract-proposal/
---

# Triage reads a contract and proposes its registration

## Objective

A sales manager who receives a supply contract in PDF has to find the number, dates, notice period, payment terms, and minimum volume by hand. This change lets the triage agent read a contract and propose its registration, with code (not the AI) converting and calculating every value, and adds the manager's explicit Save, `POST /api/v1/contracts` (US-020, `RN-10`, `RN-11`, `RN-19`).

## Change made

Cycles 1 and 2 are implemented (tasks 2 and 3): the shared contract days in `src/shared/contracts/contract-days.ts`, used by the contracts module, and the pure proposal functions in `src/modules/triage/triage-contract-proposal.ts`. The triage result and the registration endpoint are not implemented yet. The planned change, detailed in `design.md`:

- The triage final answer gains a contract reading copied exactly as written; a triage classified as `contract` returns `contractProposal` with `asWritten`, `proposed`, and `warnings` (D1, D2). No new tool.
- Pure conversion functions in `src/modules/triage/triage-contract-proposal.ts`: written dates (digits and Portuguese words), term in months ending the day before the anniversary in one function (D4), the most recent amendment per field (D5), notice days, amounts, and warnings.
- Contract calendar-day helpers and a single `noticeDeadline` rule move to `src/shared/contracts/contract-days.ts`, used by both modules (D6).
- `POST /api/v1/contracts`, manager-only, strict Zod body, `404` unknown customer, `409` duplicate number, `201` with the contract-list entry shape (D8, D9). No migration (D11).

## Resulting behavior

Not applicable yet: no behavior has been implemented. The expected behavior is specified in `specs/contract-proposal`, `specs/contract-registration`, and the modified `specs/document-triage`.

## Impact

- **API (planned):** additive `contractProposal` field in the `200` body of `POST /api/v1/triage`; new `POST /api/v1/contracts`. `openapi.json` regenerated from the Zod schemas.
- **Database:** none; no migration.
- **Business assumption to confirm:** the proposed `autoRenew` is `true` only when the contract states automatic renewal. The brief assumed no sample states it, but the scanned Palmares contract CF-2026-005 does ("será renovado automaticamente por igual período"), matching the seed. The other five say renewal depends on an amendment.
- **Open questions** Q1 to Q10 in `design.md` (stored file, payment terms as text, amendment history, number comparison, proposal for sellers, and others), each with a proposed default that the specs follow.

## Validations executed

- `pnpm exec openspec validate s3-04-triage-contract-proposal --strict --no-interactive` (2026-12-06): `Change 's3-04-triage-contract-proposal' is valid`.
- `pnpm exec prettier --write openspec/changes/s3-04-triage-contract-proposal`: the artifacts are formatted.
- Cycles 1 and 2 (2026-12-06): `pnpm test` 824 tests in 61 files passing; `pnpm test:architecture` 3 of 3; `pnpm lint` and `pnpm typecheck` clean; `pnpm test:coverage` within thresholds; the proposal, shared, and contract unit tests identical under `TZ=UTC`, `TZ=America/Recife`, and `TZ=Asia/Tokyo`. `pnpm test:integration`: not run, Docker was not available. The remaining gates run in task 6.1.

## Related artifacts

- Proposal: `openspec/changes/s3-04-triage-contract-proposal/proposal.md`
- Design: `openspec/changes/s3-04-triage-contract-proposal/design.md`
- Specifications: `openspec/changes/s3-04-triage-contract-proposal/specs/contract-proposal/spec.md`, `specs/contract-registration/spec.md`, `specs/document-triage/spec.md`
- Tasks: `openspec/changes/s3-04-triage-contract-proposal/tasks.md`
- ADRs: [ADR-0007](../adr/0007-contract-day-time-zone-convention.md), [ADR-0012](../adr/0012-document-triage-agent-architecture.md); a new ADR for the shared contract days and the term rule is planned in task 6.2.

## Usage

Not applicable yet. Once implemented: a seller or manager uploads a contract PDF to `POST /api/v1/triage` and reads `contractProposal`; a manager reviews and corrects the values and saves them with `POST /api/v1/contracts`.

## Implementation notes

- The six sample contracts are already in the seed, so saving one of them in a seeded database answers `409`.
- The Palmares PDF is a scanned image with no text layer; its values were read from the image during planning and match the seed.
