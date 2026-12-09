## Context

See `proposal.md` for the motivation. The current state that shapes the approach:

- `src/modules/triage/triage.service.ts` already wraps the model client (to count turns) and the tools (to collect tool names for the log line) around `runTriageAgent`, and maps every outcome to an HTTP status in one place. It already records a file not read (`UnreadDocument`) inside a `try/catch` so that a failed save never changes the `422`.
- `runTriageAgent` (`triage.agent.ts`) throws `TriageAgentError("turns_exhausted" | "deadline_exceeded")` or the provider error, and returns the result on success. An invalid final answer is sent back with feedback and counts as a turn, up to 6 turns.
- `triage.tools.ts` answers an unknown tool name with `{ ok: false, error: "Unknown tool." }`; `safeToolName` shows such a name as `unknown` in logs and steps (ADR 0012).
- The Anthropic adapter (`triage.anthropic-client.ts`) validates the provider response with Zod but ignores `usage`.
- Money is stored as integer cents in `*Cents` / `*_cents` columns (`prisma/schema.prisma`, RN-13).
- Administrator-only routes use `requireRole("ADMIN")` from `src/app/create-app.ts`, and the sync run list (`GET /api/v1/sync/runs`) sets the convention for run lists: newest first, `limit` 1 to 100, default 50, `400` when invalid.

## Goals / Non-Goals

**Goals:**

- One run entry for every run that reaches the agent, written by the same service that already maps the outcome, with no document content (ADR 0012).
- An exact, integer cost estimate that respects the integer-money convention while staying meaningful for runs that cost a fraction of a cent.
- A failure to record never changes the answer.
- No new module, no import between modules, one additive migration.

**Non-Goals:**

- A generic audit log for other agents or features. The table is named for agent runs so that a later agent can reuse it with an additive column, but no such column is added now.
- Retention, deletion, filters, or pagination cursors in the history.
- Changing what the triage log line carries.

## Decisions

### D1: Where the run is recorded

- **Choice:** `createTriageService` records the run, after the result is known and before it returns or throws. It already owns the outcome mapping, the model and tool wrappers, and the `UnreadDocument` pattern. A new port `AgentRunRecorder { record(entry: AgentRunEntry): Promise<void> }` is injected through `TriageServiceOptions` (and so through `createPortfolioTriageService`), implemented by a new `triage.agent-runs.repository.ts` over the shared Prisma client, and created in `src/app/create-app.ts`. The service starts its clock when the run starts (after the model availability check), so `400`, `413`, `422 not_a_pdf`, and `503` never create a run. A clock `now: () => number` (default `Date.now`) is injected for duration tests.
- **Rationale:** Single responsibility stays clear: the agent runs the loop, the service orchestrates the request and its records, the repository persists. The agent does not learn about persistence. The facts of a run, its cost and the bounded save (D2, D4, D10) live in `triage-run-log.ts`, which the service starts for each run.
- **Alternatives rejected:** Recording inside `runTriageAgent` (gives the loop a database port and duplicates the outcome mapping); an Express middleware after the response (no access to tokens or tools, and it would run for requests that never reach the agent); fire-and-forget saving (a rejected promise would be unobserved and tests would race with the write).

### D2: Collecting the facts of a run

- **Choice:** The existing wrappers in the service collect everything:
  - the model wrapper adds the `usage` of each received answer to two counters;
  - the tools wrapper puts the call's name in `toolsCalled` when it is one of the offered tools (checked against `tools.definitions`, as `safeToolName` does), otherwise in `toolsRefused`, cut to its first 64 Unicode code points (`Array.from(name).slice(0, 64).join("")`, so no surrogate pair is split). The log line keeps using `safeToolName`, so a refused name is still logged as `unknown`, and the steps are unchanged.
  - the classification is taken from the result on success only.
  - control characters (Unicode category `Cc`, which includes U+0000) are removed from each refused name by the repository, as it writes the row. PostgreSQL text cannot hold U+0000, so one such name would otherwise lose the whole entry, and it is the entry an administrator most needs. The repository is where that storage limit lives, so it holds for any caller. The service cuts to 64 first, so a stored name has at most 64 characters. Rejected: removing them in the service (a second caller of the repository would be exposed); escaping them (keeps bytes nobody can read and can pass the 64 characters).
    Because the counters live in the service, the facts of a failed run are still known when `runTriageAgent` throws. `triage.tools.ts` keeps refusing unknown names exactly as today.
- **Rationale:** No change to the agent's signature for recording, and one place decides what is "offered". The offered names have at most 16 characters, so 64 leaves room for any plausible tool name while bounding what an injected name can carry.
- **Alternatives rejected:** Storing refused names as `unknown` (the requirement asks for the name, which is what makes an injection attempt visible to an administrator); storing the refused call's arguments (they can carry document content); allowing only `[A-Za-z0-9_-]` (would silently change what the model asked for; the name is already bounded, never logged, and shown only to administrators).

### D3: Token usage from the provider

- **Choice:** `ModelResponse` gains an optional `usage?: { inputTokens: number; outputTokens: number }`. The Anthropic adapter always fills it: it reads `usage.input_tokens` and `usage.output_tokens` with a Zod schema of non-negative integers, and when the provider's `usage` is missing or invalid it returns zeros for both and does not fail: the answer itself is still valid. Whoever sums the tokens treats an absent `usage` (a model client that reports none) as zero. A call that throws, is aborted, or times out contributes nothing, because no answer was received. Prompt-cache token fields are not read: the agent sends no `cache_control`, so they are always zero.
- **Rationale:** The provider reports the tokens it bills, including the PDF read as input. Failing a triage because of a missing metric would put a monitoring detail above the user's answer.
- **Alternatives rejected:** Counting tokens locally (inexact for PDFs and images); failing on missing usage (see rationale); a required `usage` field (every model client and every scripted test answer would have to state a count that only the real provider knows).

### D4: Cost unit and column type

- **Choice:** Prices are whole **cents per million tokens**, the unit the provider publishes (for example "$3 / MTok" is `300`). The cost is stored as a whole number of **millionths of a cent** (`estimated_cost_microcents`): `inputTokens × inputPrice + outputTokens × outputPrice`. This product is exact, so there is no rounding and no floating point. The column is `BIGINT` (Prisma `BigInt?`), converted to a JavaScript `number` in the repository. The value stays far below `Number.MAX_SAFE_INTEGER` (2^53): with the price ceiling of 1,000,000 and at most 6 calls of at most about 1 million input tokens each, a run stays below about 1.3 × 10^13. The column is nullable for runs recorded without prices.
- **Rationale:** RN-13 stores money as an integer of a minor unit, and this keeps that rule: an integer, named after its unit, with no decimals. Plain cents cannot represent a run: 5,000 input tokens at `100` cents per million tokens cost 0.5 cent and would round to 0, so the average per document would be meaningless.
- **Alternatives rejected:** an `Int` of cents (most runs round to 0); `Decimal` (the first non-integer money column of the repository, with `Decimal.js` values to serialize and its own rounding rules); `Float` (inexact); storing only tokens and computing cost when reading (changing a price later would rewrite the cost of past runs, while the estimate must reflect the price at run time); a 32-bit `Int` of microcents (overflows at about 21.47 dollars per run, which a long PDF on an expensive model can reach).

### D5: Price settings and what happens without them

- **Choice:** Two new optional variables in `src/shared/config/env.ts`, next to `ANTHROPIC_MODEL`, because the price belongs to the configured model: `ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS` and `ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS`. An empty or absent value means "not configured", as for the other `ANTHROPIC_*` settings. A configured value must be a whole number from 0 to 1,000,000; otherwise startup fails with a Zod error that names the variable and does not echo the value (tested). The cost is computed only when both are configured; otherwise it is `null`, the run is still recorded with its tokens, and the average ignores it. `0` is a valid price, for example for a free test model, and gives a cost of `0`, which does count in the average. `.env.example` documents both, empty and with their unit, with no price filled in. The currency is the provider's billing currency (US dollar cents for Anthropic). The API does not convert it and does not name it.
- **Rationale:** The owner's preference: an unknown price must not invent a cost (a `0` would drag the average down) and must not stop the triage. Failing at startup on a malformed price follows the repository rule for invalid settings (for example `ERP_REQUEST_TIMEOUT_MS`) and avoids silently recording wrong costs.
- **Alternatives rejected:** `TRIAGE_*` names (the price follows the model setting, not the endpoint); dollars as decimal text such as `3.00` (needs decimal parsing for no gain at today's prices); treating a malformed value as not configured (hides a typo); refusing the triage without prices (couples a metric to availability).

### D6: Outcome mapping

The service maps each outcome to the HTTP answer and to the run `result`:

| Outcome                                                                    | HTTP  | `result`          | Unread record   |
| -------------------------------------------------------------------------- | ----- | ----------------- | --------------- |
| Valid result                                                               | `200` | `success`         | no              |
| `DocumentRejectedError`                                                    | `422` | `unreadable_pdf`  | yes (unchanged) |
| Deadline reached                                                           | `504` | `timeout`         | no              |
| Two invalid answers in a row (D7)                                          | `502` | `invalid_answer`  | no              |
| 6 turns without a valid answer                                             | `502` | `turns_exhausted` | no              |
| Any other provider failure                                                 | `502` | `provider_error`  | no              |
| Result fails the published schema, database or tool failure, anything else | `502` | `internal_error`  | no              |

The adapter already reduces every provider failure to a fixed `Error("The model provider failed.")`. A small typed error (`ProviderFailedError`), thrown by the adapter in place of the plain `Error`, lets the service tell `provider_error` from `internal_error` without reading messages. The run entry has no free-text field, so no provider message or stack can reach it.

### D7: Two invalid final answers in a row

- **Choice:** The loop remembers whether the previous response was an invalid final answer. A new invalid final answer right after an invalid one throws `TriageAgentError("invalid_answer")`. A response with tool calls resets the flag. The 6-turn cap is unchanged, and the first invalid answer is still sent back with corrective feedback.
- **Rationale:** This is the requirement as written ("two invalid model answers in a row"). It bounds the cost of a model that cannot produce the format, and the tool-call reset keeps "in a row" literal.
- **Alternatives rejected:** Counting two invalid answers anywhere in the run (not "in a row"); keeping the 6-turn retry (contradicts the requirement).
- **Trade-off:** ADR 0012 notes that a real model may wrap its JSON in a markdown code block. Such a model now fails after 2 turns instead of retrying until 6. See Risks.

### D8: History route and response

- **Choice:** `GET /api/v1/triage/runs` in `triage.router.ts`, guarded by an `adminGuard` injected from `src/app/create-app.ts` (`requireRole("ADMIN")`), registered next to `POST /` (which keeps `accessGuard` for `SELLER` and `MANAGER`). The guard runs before Zod parses the query: `limit` is `z.coerce.number().int().min(1).max(100).default(50)`, as in the sync run list, and, as there, the query object is strict: any other query parameter is also answered with `400`. The service method (or a small `triage.agent-runs.service.ts`) reads through the repository:
  - runs: `findMany` ordered by `startedAt desc, id desc`, `take: limit`, served by a composite index on `(started_at DESC, id DESC)`;
  - average: `aggregate` of `_sum` and `_count` of `estimatedCostMicrocents` where it is not null, over all rows. It is rounded exactly with `BigInt` as `(2 × sum + count) / (2 × count)` (halves up, costs are never negative), and is `null` when the count is 0.
    The body is validated with the Zod schema registered in OpenAPI before it is sent:

  ```json
  {
    "averageCostPerDocumentMicrocents": 1785000,
    "runs": [
      {
        "id": "7f9c0f0e-2c1a-4f7e-9a51-0d7f3c1e8b22",
        "startedAt": "2026-12-08T13:05:00.000Z",
        "documentType": "contract",
        "result": "success",
        "toolsCalled": ["find_customer"],
        "toolsRefused": ["drop_all"],
        "durationMs": 2000,
        "inputTokens": 3700,
        "outputTokens": 450,
        "estimatedCostMicrocents": 1785000
      }
    ]
  }
  ```

- **Rationale:** The average is the headline figure, so it comes first. The run list follows the convention of the existing sync run list (newest first, `limit` 1 to 100, default 50), so the admin screens behave alike. The average covers all runs, not the page, because a per-page average would change with `limit`. Failed runs with a cost count, because they spend tokens on a document like a successful one.
- **Alternatives rejected:** A cursor or page number (no requirement; can be added later without breaking the contract); `AVG()` as a float (inexact rounding); a separate `/runs/summary` route (the requirement puts the average at the top of the same response); averaging only successful runs (hides what failures cost; see Assumptions).

### D9: Data model and migration

- **Choice:** A new Prisma model `AgentRun` mapped to `agent_runs`:

  | Field                     | Column                      | Type                                                        |
  | ------------------------- | --------------------------- | ----------------------------------------------------------- |
  | `id`                      | `id`                        | `String @id @default(uuid())`                               |
  | `startedAt`               | `started_at`                | `DateTime`                                                  |
  | `documentType`            | `document_type`             | `AgentRunDocumentType?` (enum `order`, `contract`, `other`) |
  | `result`                  | `result`                    | `AgentRunResult` (enum of the seven results of D6)          |
  | `toolsCalled`             | `tools_called`              | `String[]`                                                  |
  | `toolsRefused`            | `tools_refused`             | `String[]`                                                  |
  | `durationMs`              | `duration_ms`               | `Int`                                                       |
  | `inputTokens`             | `input_tokens`              | `Int`                                                       |
  | `outputTokens`            | `output_tokens`             | `Int`                                                       |
  | `estimatedCostMicrocents` | `estimated_cost_microcents` | `BigInt?`                                                   |

  with `@@index([startedAt(sort: Desc), id(sort: Desc)])`. One new additive migration, `<timestamp>_s3_05_agent_runs`, creates the two enums, the table, and the index. No applied migration is touched. There is no foreign key: the entry holds no user.

- **Rationale:** Enums keep the closed sets closed in the database. PostgreSQL text arrays keep the call order and need no join table. Tokens fit a 32-bit integer (at most 6 answers per run).
- **Alternatives rejected:** A `requestedById` column (not asked for, and it ties a cost record to a person; see Assumptions); a JSON column for tools (weaker typing, no gain); a generic `agent` column (no second agent exists; it can be added later as an additive column with a default).

### D10: Failure to save, and a time limit for the save

- **Choice:** The service wraps `agentRuns.record` so that a failure never leaves it, and logs `logger.warn({ status }, "The agent run record could not be saved")` with the triage status only. Two bounds apply:
  - **The save gets 2 seconds.** A save that has not finished by then is treated exactly like a failed one: one warning, and the answer goes out.
  - **The answer never waits past the triage limit.** The answer waits for the save only while the 60 seconds of the triage last (counted from the start of the run). A run that ends at the limit (`504`) does not wait at all: the save goes on by itself, still under its own 2 seconds and its own warning.
- **Why 2 seconds:** the write is one row without joins and normally takes milliseconds; 2 seconds leaves room for a cold or busy connection pool without a false warning, and is small next to a model call of several seconds.
- **Rationale:** The requirement: the answer never depends on the record, not even on how long the record takes, and `document-triage` requires every triage to end within 60 seconds. Awaiting a healthy save keeps the write ordered with the response in every run that does not end at the limit.
- **Alternatives rejected:** Awaiting without a bound (a stuck database would hold the answer); a plain 2-second wait (a `504` could leave at 62 seconds); taking the 2 seconds out of the model's time (changes when a slow triage fails, to protect a record); never awaiting (an unobserved write in every run).
- **Trade-offs:** A write abandoned by the 2 seconds is not cancelled and may still succeed later, so a warning does not prove that the entry is missing. In a run that ends at the limit the entry can appear just after the response, so a test that reads it back must wait for it. The save of a file not read (`422`) is older and stays unbounded.

### D11: Module boundaries and ADR

- **Choice:** Everything lives in `src/modules/triage` plus wiring in `src/app/create-app.ts` and the two settings in `src/shared/config/env.ts`. No module imports another. The ADR is evaluated at consolidation (`citi-close-change`). Expected outcome: a short ADR (`0018`) is warranted. It would record that a triage now keeps a run entry, including the classification and the untrusted refused tool names, which ADR 0012 did not allow ("nothing is stored"), and that agent cost uses a sub-cent integer unit, an exception to RN-13's cents.

## Assumptions

Accepted as written by the user on 2026-12-08. Each is written into the specs as stated:

- **A1. "Two invalid answers in a row".** Two consecutive model responses that are both invalid final answers. A response with tool calls between them resets the count (D7).
- **A2. Average over every result.** The average per document includes failed runs that have a cost, because they spent tokens on a document (D8).
- **A3. Which runs exist.** Only requests that reach the agent create a run. `422 not_a_pdf` and `503` do not, while `422 unreadable_pdf` does, in addition to its unread record.
- **A4. Called versus refused.** A call to an offered tool with invalid arguments is "called", not "refused". "Refused" means a name outside the offered list only.
- **A5. No requester in the run.** The entry does not keep who requested the triage, and it does not keep the model name. Both could be added later as additive columns.
- **A6. Currency.** Prices and costs are in cents of the provider's billing currency (US dollars for Anthropic). The API names no currency and converts nothing.

## Risks / Trade-offs

- [A model that wraps its JSON in a markdown block now fails after 2 turns (D7)] → The run log makes this visible as `invalid_answer`. The prompt already asks for bare JSON, and accepting a fenced block is a separate, specifiable change if the rate is high.
- [A refused tool name is model output and can carry up to 64 characters copied from the document] → It is never logged, it is bounded, and it is shown only to administrators as JSON text. The web must render it as text, never as HTML.
- [The cost is an estimate: prices change and a missing `usage` counts as zero] → The field is named "estimated", prices are snapshotted into the cost at run time, and runs without prices are excluded from the average instead of counting as free.
- [The table grows without a limit] → Rows are small (no content). Retention is a later change.
- [A save failure loses the entry silently, apart from one warning] → This is accepted by the requirement. The warning lets operations notice repeated failures.
- [A timed-out run records a duration of about 60,000 ms and only the tokens of answers received before the deadline] → This is documented in the spec. The cost of the aborted call is unknown to the API.

## Migration Plan

1. Deploy the additive migration with the code. Existing data is untouched and the table starts empty.
2. Set `ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS` and `ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS` in each environment that runs triage, for the configured model (the deploy notes must list the price of that model). Without them, runs are recorded with an empty cost.
3. Rollback: deploy the previous code. The table stays unused and harmless, and is not dropped (applied migrations are never rewritten).
