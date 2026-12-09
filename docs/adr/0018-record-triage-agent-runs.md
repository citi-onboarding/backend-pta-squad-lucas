---
title: ADR-0018
status: accepted
date: 2026-12-08
owners: [Benjamim Bahia]
tags: [triage, ai-agent, privacy, cost, money]
supersedes: null
superseded_by: null
---

# 0018: Record each triage agent run, without document content, and estimate its cost

## Context

[ADR-0012](0012-document-triage-agent-architecture.md) built the document triage
agent on the premise that a triage only suggests: nothing read from a document is
stored or acted on without a person confirming it (`RN-10`). The only thing a
triage could save was the record of a file that was not read, and a successful
one left nothing but a log line.

The agent calls a paid external model, and F23 / US-023 asks that every run be
recorded, so that an administrator can audit what the agent did and follow its
cost. That needs data kept from a triage, a money value smaller than a cent, and
a rule for what happens when the record cannot be written. These cross the data
contract and the privacy posture, so they are recorded here.

## Decision

This decision adds one exception to "nothing is saved". The other decisions of
ADR-0012 stand: the PDF goes to the model natively and is never stored, the
customer outcome is decided by code, the tools only read, and the provider limits
apply.

1. **One entry per run, with a closed list of fields.** Every request that
   reaches the agent leaves one row in `agent_runs`, whatever its outcome: start
   time, document type (only for a success), result, tools called, tools
   refused, duration, steps (model calls that answered), the SHA-256 of the
   PDF, input tokens, output tokens, and estimated cost.
   - The SHA-256 names the document without keeping its content, so a run can
     be tied to a file someone reports.
   - Never stored: the file, its text, the reason, the notes, the text of the
     steps, the
     customer, the CNPJ, tool arguments or results, provider messages, the model
     name, or who asked.
   - The document type is the classification of the result. It comes from
     reading the document and is stored without a person confirming it. The
     product owner (Lucas, 2026-12-09) accepted this under `RN-10`: it is audit
     metadata about the run, never a business record.
   - A refused tool name is text chosen by the model. It is cut to its first 64
     characters, control characters are removed (PostgreSQL cannot store the
     null character), it is never logged, and clients must show it as plain text.
2. **Cost is a whole number of millionths of a cent, in a `BIGINT`.** It is
   `input tokens × input price + output tokens × output price`, with both prices
   in US dollar cents per million tokens: the provider bills in USD, and the
   portal shows this cost in US$, not converted to reais (decided by Lucas,
   2026-12-09). The product is
   exact, with no rounding and no floating point. This is an exception to storing
   money in cents (`RN-13`): one run often costs less than a cent, so cents would
   round most runs to zero.
3. **Prices come from the environment.**
   `ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS` and
   `ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS` are optional whole numbers from 0
   to 1,000,000. Without both, the run is saved with a null cost, which the
   average ignores. Zero is a valid price. A malformed value stops the startup
   with an error that names the variable and does not show the value. The cost is
   fixed when the run is saved, so a later price change does not rewrite history.
4. **The record never changes the answer.** A save has 2 seconds, and the answer
   never waits for it past the 60-second limit of the triage, so a `504` does not
   wait at all. A failed or slow save logs one warning with the HTTP status only.
5. **Two invalid final answers in a row end the run.** Before, each invalid
   answer was sent back with corrective feedback until the 6-turn limit. Now the
   first one is still sent back, and a second one right after it answers `502`.
   A tool call in between breaks the sequence. The 6-turn limit stays.
6. **Only administrators read the history.** `GET /api/v1/triage/runs` requires
   the `ADMIN` role, which may not run a triage. It answers the latest runs and
   the average cost over every run that has a cost.

## Consequences

### Positive

- An administrator can see how each run ended, which tools the model asked for,
  including ones that do not exist, and what a document costs on average.
- A model that cannot produce the answer format stops after two calls instead of
  six, which bounds what a broken run costs.
- A database problem in the run log cannot fail or delay a triage past its limit.

### Negative

- A triage now writes to the database. Part of what it keeps comes from the
  model's reading of the document: the document type, and refused tool names,
  into which a manipulated model could put up to 64 characters of the document,
  such as a CNPJ.
- A model that wraps its JSON answer in a markdown code block (a risk ADR-0012
  already names) now fails after 2 turns instead of having up to 6. No run
  against a real model measured how often this happens.
- The cost is an estimate. It counts only the usage of answers that arrived, so
  a call cut off by the time limit is missing, and an answer without a readable
  usage counts as zero. The prices are not tied to the model name, so changing
  `ANTHROPIC_MODEL` without changing them records wrong costs.
- A save abandoned after 2 seconds is not cancelled and may still succeed, and a
  run that fails to save is lost apart from the warning.
- The table has no retention rule and grows with every triage. The average reads
  all of it on each request.
- Deployed environments need the additive migration and the two price settings.

## Alternatives considered

### Logs only

A log line cannot be queried for an average, and refused tool names may not be
logged. Rejected.

### Cost in cents, as a decimal, or computed when read

Cents round most runs to zero. A decimal would be the first non-integer money
column. Computing on read would let a price change rewrite past costs. Rejected.

### Refusing the triage, or recording zero, without prices

Refusing couples a metric to availability. Zero would pull the average down and
read as free. Rejected for a null cost.

### Waiting for the save without a limit, or never waiting

Without a limit a stuck database holds the answer. Never waiting leaves every
write unobserved. Rejected for the two bounds.

### Storing who requested the run

Not asked for, and it ties a cost record to a person. It can be added later.

## References

- Change summary: [`s3-05-agent-run-log`](../changes/s3-05-agent-run-log.md)
- OpenSpec change: `openspec/changes/s3-05-agent-run-log/` (design D1 to D11 and
  assumptions A1 to A6)
- Agent architecture: [ADR-0012](0012-document-triage-agent-architecture.md)
