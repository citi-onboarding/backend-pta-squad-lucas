---
change_id: s3-05-agent-run-log
date: 2026-12-08
status: in-progress
owners: [Benja]
tags: [triage, ai-agent, cost, audit, privacy, f23, us-023, s3-05]
related_adrs: [ADR-0018, ADR-0012]
openspec_change: openspec/changes/s3-05-agent-run-log/
---

# Record every run of the document triage agent

## Objective

Let an administrator audit what the triage agent did and follow what it costs,
without keeping anything read from a document (F23 / US-023).

## Change made

- **Storage.** A new table `agent_runs`, created by the additive migration
  `20261208120000_s3_05_agent_runs` (two enums, the table, one index, no foreign
  key). The generated Prisma client is committed with it. A second additive
  migration, `20261209180000_s3_05_agent_run_steps_and_document`, adds the
  number of steps and the SHA-256 of the PDF.
- **Recording.** `triage-run-log.ts` collects the facts of a run (tools, tokens,
  cost, duration, steps, and the document's SHA-256, never its content) and saves them through `triage.agent-runs.repository.ts`, which
  also removes control characters from refused tool names.
- **Agent loop.** A second invalid final answer right after an invalid one ends
  the run. The Anthropic adapter reads the token usage, and its failures are a
  typed `ProviderFailedError`, so they can be told apart from internal failures.
- **History.** `GET /api/v1/triage/runs`, with the average computed with
  `BigInt` in `triage.agent-runs.service.ts`. The route is an optional option of
  the triage router and is wired in `src/app/create-app.ts`.
- **Settings.** Two optional prices in `src/shared/config/env.ts` and
  `.env.example`.

## Resulting behavior

- Every triage that reaches the agent leaves one run: `success`,
  `unreadable_pdf`, `timeout`, `invalid_answer`, `turns_exhausted`,
  `provider_error`, or `internal_error`. Requests refused before that (`401`,
  `403`, `400`, `413`, a file that is not a PDF, or `503`) leave none.
- A run holds its start time, document type (only for a success), result, tools
  called and refused, duration, input and output tokens, and estimated cost. It
  holds no file, document text, CNPJ, customer, tool argument, or requester.
- Two invalid answers in a row answer `502` after 2 model calls.
- Without both prices the cost is null.
- A run that cannot be saved does not change the answer; one warning is logged.
- An `ADMIN` reads the runs, newest first, with the average cost per document
  first. `SELLER`, `MANAGER`, and `FINANCE` get `403`; no valid session gets
  `401`; an invalid `limit` or another query parameter gets `400`.

## Impact

- **API.** One new route. The request and response of `POST /api/v1/triage` are
  unchanged.
- **Behavior change.** A triage that used to recover on a third answer after two
  invalid ones now fails with `502`.
- **Database.** One additive migration. Railway applies it in its pre-deploy
  command; other environments run `pnpm db:migrate:deploy`. Rolling back the code
  leaves the table unused.
- **Environment.** Two new optional variables. A malformed value stops the
  startup.
- **Web.** The history screen is not part of this change. `toolsRefused` is
  untrusted text and must be shown as plain text.
- **Risks.** See [ADR-0018](../adr/0018-record-triage-agent-runs.md): refused
  names can carry up to 64 characters chosen by the model, a model that wraps its
  JSON in markdown fails sooner, and the cost is an estimate.

## Validations executed

Run on 2026-12-08, Windows, branch `S3-05-agent-run-log` at `58cfee3`, with
Node 24.22.1 (the repository asks for Node 22). Only documents changed after
these runs.

- `pnpm verify` → exit 1, at `pnpm openapi:check` ("openapi.json is stale"). The
  steps before it passed: typecheck, lint, `Tests 819 passed (819)` in 62 files,
  architecture `3 passed`, `Totals: 29 passed, 0 failed`.
- The two steps `verify` did not reach: the OpenAPI check ignoring line endings →
  exit 0, so the failure is the CRLF checkout only; `pnpm skills:check` → passed.
- `pnpm test:coverage` → 819 passed; 97.82% statements, 95.6% branches, 98.5%
  functions, 97.75% lines. Coverage measures `src/shared` only, so it does not
  include the triage module.
- `pnpm test:integration` → `Tests 664 passed (664)` in 35 files.
- `pnpm build` → exit 0.
- `pnpm test:container` → all 13 migrations applied, smoke test passed. Port 3001
  was taken by another local process, so it was repeated from a copy of the script
  that publishes port 3101 → passed.
- `pnpm format:check` → fails on this CRLF checkout (420 files);
  `prettier --check --end-of-line auto .` → passed.
- `pnpm exec openspec validate s3-05-agent-run-log --strict` → valid.
- Red, Green, and Refactor evidence of the four cycles is in `tasks.md`.
- Not run: a triage against the real model provider.

## Related artifacts

- Proposal: `openspec/changes/s3-05-agent-run-log/proposal.md`
- Design: `openspec/changes/s3-05-agent-run-log/design.md`
- Specifications: `openspec/changes/s3-05-agent-run-log/specs/agent-run-log/`
  (new) and `specs/document-triage/` (modified)
- Tasks: `openspec/changes/s3-05-agent-run-log/tasks.md`
- ADRs: [ADR-0018](../adr/0018-record-triage-agent-runs.md), accepted, and
  [ADR-0012](../adr/0012-document-triage-agent-architecture.md)
- Earlier change: [add-document-triage-agent](add-document-triage-agent.md)

## Usage

1. Apply the migration.
2. Set `ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS` and
   `ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS` to the price of the configured
   model, in whole cents per million tokens (US$ 3 per million is `300`).
3. As an `ADMIN`, call `GET /api/v1/triage/runs?limit=50` (`limit` from 1 to
   100, default 50). Costs are millionths of a cent: divide by 100,000,000 for
   dollars.

## Implementation notes

- **ADR assessment.** Warranted: the change adds a data contract and changes the
  privacy posture of ADR-0012. Recorded as ADR-0018.
- A response that fails its schema answers `500` without a log line, as in the
  other routers.
- The list and the average are two reads, so a run saved between them can appear
  in only one.
- The average reads the whole table, which has no retention rule.
- The save of a file not read (`422`) still has no time limit.
- The change is not archived. Archiving happens after the pull request is merged
  and needs its own explicit confirmation.
