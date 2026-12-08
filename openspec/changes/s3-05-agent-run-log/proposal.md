## Why

The document triage agent (S2-03, `POST /api/v1/triage`) calls a paid external model, but nothing records what it did: a finished triage leaves only a log line, a tool name the model invents is answered with "Unknown tool" and leaves no trace, and nobody can tell what one document costs. F23 / US-023 asks that every run of the agent be recorded, so that an administrator can audit what the agent did and follow its cost, without ever keeping anything read from a document (ADR 0012).

## What Changes

- Record one run entry for every run of the triage agent, whether it ends in success or in failure: the document type, the tools called, the tools refused, the result (success or the kind of failure), the duration, the input tokens, the output tokens, and the estimated cost.
- Keep refusing a tool name that is not one of the offered tools, and now also record the refusal in the run entry. Only the name is kept, cut to a safe length, because it comes from the model.
- Sum the tokens from the usage that the provider reports with each model answer, across every model call of the run.
- Estimate the cost from two prices per million tokens (input and output) read from environment variables. When the prices are not configured, the run is still recorded with an empty cost.
- End the triage with `502` when the model gives two invalid final answers in a row. Today an invalid answer is sent back with corrective feedback until the 6-turn limit; after this change a second consecutive invalid answer ends the run. The run entry is the only thing saved.
- A failure to save the run entry never changes the triage answer.
- Add `GET /api/v1/triage/runs` for administrators only: the recent runs, newest first, with the average cost per document at the top of the response. `SELLER`, `MANAGER`, and `FINANCE` receive `403`; a request without a session receives `401`.
- Register the new route and its schemas in OpenAPI and regenerate `openapi.json`.
- **BREAKING (behavior):** a triage that used to recover from two consecutive invalid answers by a third attempt now ends in `502`.

### In scope

- The run entry, its storage in a new table, the recording in every agent outcome, the cost estimate, the two price settings, the administrator history route, and its contract.
- The change to the invalid-answer rule of the agent loop.
- Tests for each scenario, including the guarantee that no document content reaches the run entry, the logs, or the history response.

### Out of scope (non-goals)

- Storing the file, the text read from it, the model's answer, tool arguments, tool results, the reason, the notes, the steps, or the customer found (ADR 0012).
- Storing who requested the triage in the run entry.
- Runs that never reach the agent: requests refused for access (`401`, `403`), for the upload (`400`, `413`), as a file that is not a PDF (`422` `not_a_pdf`), or because no model is configured (`503`).
- Filters, pagination cursors, totals per period, exports, or charts in the history; deleting or retaining old runs.
- Converting currencies, reading live prices from the provider, or counting prompt-cache tokens (the agent does not use prompt caching).
- Any change to the `steps` shown to the person, to the log line of a triage (a refused tool is still shown there as `unknown`), or to the customer decision.
- The web screen of the history (tracked in the frontend repository).

## Capabilities

### New Capabilities

- `agent-run-log`: Recording every run of the document triage agent (document type, tools called and refused, result, duration, tokens, estimated cost) without any document content, and the administrator history with the average cost per document.

### Modified Capabilities

- `document-triage`: The rule "nothing is saved" now allows the run entry; failures that reach the agent (`502`, `504`, and the provider's `422`) now leave a run entry; two invalid final answers in a row end the triage with `502`; a refused tool is recorded in the run entry.

## Impact

- **API:** new `GET /api/v1/triage/runs` (`200`, `400`, `401`, `403`). `POST /api/v1/triage` keeps its request and response contract; only the outcome of a second consecutive invalid model answer changes (`502` sooner). `openapi.json` is regenerated.
- **Database:** one additive migration creates the `agent_runs` table and its enums. No applied migration is touched; no existing table changes.
- **Configuration:** two new optional environment variables, `ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS` and `ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS`, documented in `.env.example`. A malformed value stops the startup with an error that names the variable without showing its value.
- **Security and privacy:** the run entry holds no document data, no user identity, and no tool arguments. Refused tool names come from the model and are cut to 64 characters; they are never logged. The history is limited to `ADMIN`.
- **Observability:** the existing triage log line is unchanged. A failure to save a run entry adds one warning with the HTTP status only.
- **Business:** administrators can audit agent behavior and follow the cost per document. The cost is an estimate: it depends on configured prices and on the usage the provider reports.
- **Documentation:** `docs/changes/s3-05-agent-run-log.md` before archiving. ADR 0012 lists what may leave or be kept from a triage; this change keeps its decisions, and the design evaluates whether an ADR is needed.
