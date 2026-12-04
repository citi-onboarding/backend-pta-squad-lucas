---
title: ADR-0013
status: proposed
date: 2026-12-03
owners: []
tags:
  - triage
  - ai-agent
  - model-choice
supersedes: null
superseded_by: null
---

# 0013: Production model of the document triage agent

## Context

[ADR-0012](0012-document-triage-agent-architecture.md) fixes the architecture of the triage agent and leaves the production model open. The model name is read from `ANTHROPIC_MODEL`. Two models were run against the same 18 test PDFs: `claude-sonnet-5-5` and `claude-haiku-5-5`.

Triage is for the roles `SELLER` and `MANAGER`; `ADMIN` and `FINANCE` are refused. A seller sees only the customers of their own portfolio (`RN-08`), and a manager sees all customers. The two real-model runs with the 18 sample PDFs (Sonnet 5.5 on 2026-12-02, Haiku 5.5 on 2026-12-03) happened before the role change and the portfolio filter, which are covered by automated tests only.

### How the data was obtained, and its limits

- The sample is 18 documents: 6 contracts and 12 orders. The expected classification comes from the folder that holds each file.
- There is one 18-document run per model: Sonnet on 2026-12-02, Haiku on 2026-12-03. The script records the model name as typed by the person running it.
- The first Sonnet run did not save response details. The Sonnet details used below come from two later partial runs on 2026-12-03, covering 10 of the documents. The Haiku details cover all 18. So the comparison of notes is made on those 10 documents, and its Sonnet side is not the same run as the Sonnet totals.
- The author checked 6 of the 18 documents by hand against the PDF: 06, 09, 15, 16, 17, and 18. In all 6 the result matched the PDF. Document 07 was checked only from its text and is not counted. This is the author's report; the result files do not record it. The other 12 were not checked against the PDF, so their customer outcomes are what the system returned, not verified correct answers. All 6 checked documents are `confirmed` ones, so no `needs_choice` outcome was checked.
- Documents are identified below only by the position in which the script sent them.

### Classification, customer outcome, and status (18-document runs)

| Measure                                   | Sonnet   | Haiku    |
| ----------------------------------------- | -------- | -------- |
| HTTP 200                                  | 18/18    | 18/18    |
| Contracts classified as expected          | 6/6      | 6/6      |
| Orders classified as expected             | 12/12    | 12/12    |
| Customer `confirmed`                      | 14       | 14       |
| Customer `needs_choice` (one option)      | 4        | 4        |
| Customer `not_found`                      | 0        | 0        |
| Total duration seen by the client (s)     | 162.8    | 144.4    |
| Shortest and longest document (s)         | 6.8–15.2 | 4.4–10.9 |
| Model turns, total (limit 6 per document) | 42       | 28       |
| Most turns in one document                | 5        | 2        |

The outcome (`confirmed` or `needs_choice`) is the same for both models in all 18 documents. The matched customer and the options can be compared only on the 10 documents with details from both, and there they are the same. The four `needs_choice` documents are 08, 12, 13, and 14. For each of them both models state that the document holds no CNPJ.

### Duration and turns per document

| Document | Kind     | Sonnet (s) | Sonnet turns | Haiku (s) | Haiku turns |
| -------- | -------- | ---------- | ------------ | --------- | ----------- |
| 01       | contract | 8.8        | 1            | 7.7       | 1           |
| 02       | contract | 8.4        | 3            | 7.8       | 1           |
| 03       | contract | 9.1        | 3            | 8.7       | 2           |
| 04       | contract | 11.8       | 3            | 7.4       | 1           |
| 05       | contract | 9.0        | 3            | 7.4       | 1           |
| 06       | contract | 9.1        | 3            | 10.9      | 2           |
| 07       | order    | 8.3        | 1            | 8.6       | 2           |
| 08       | order    | 7.0        | 2            | 5.7       | 1           |
| 09       | order    | 10.0       | 2            | 6.7       | 1           |
| 10       | order    | 6.9        | 2            | 10.5      | 2           |
| 11       | order    | 9.3        | 2            | 10.7      | 2           |
| 12       | order    | 15.2       | 5            | 6.9       | 2           |
| 13       | order    | 7.2        | 2            | 4.4       | 1           |
| 14       | order    | 8.3        | 2            | 5.3       | 1           |
| 15       | order    | 6.8        | 2            | 7.3       | 2           |
| 16       | order    | 8.4        | 1            | 10.4      | 2           |
| 17       | order    | 11.7       | 3            | 10.2      | 2           |
| 18       | order    | 7.5        | 2            | 7.8       | 2           |

Turns come from the server log, matched to documents by order, because the log carries no file name. Tool use also varies between runs of the same model: document 16 used no tool in the first Sonnet run and two customer queries in the later one.

### What the models reported (10 documents with details from both)

- Only the Sonnet found a price divergence in document 09: 109.00 in the order against 116.10 in the catalogue.
- Only the Sonnet found a second price divergence, in document 14: 18.25 in the order against 19.48 in the catalogue.
- Only the Sonnet found that document 17 has one item it could not find in the catalogue and one item that is inactive.
- Only the Sonnet reported that the single name option of document 13 is stored with a blocked status.
- The Haiku called no product, contract, or receivable tool. Its logged tool calls in all 18 documents are customer queries only. In some answers (documents 10, 13, and 17) it said that it had not checked the catalogue. In others, such as 09 and 14, it did not say so, so a reader could not tell from those notes that no price was compared.

These tools are optional for the model. A missing finding is therefore not visible as an error: the status is 200 and the classification and customer outcome are the same.

### Other findings

- **The company's own CNPJ.** The agent must ignore the CNPJ of DistriLux itself, which appears as the supplier or contracted party in several documents. No rule in code does this, and the prompt asks the model to copy every CNPJ written in the document. In this test data the CNPJ, as both models transcribed it, fails the check-digit test, so the code discards it like any invalid CNPJ. That **masked** the risk: the runs did not test it. The real DistriLux CNPJ will be valid in production. Without a fixed own-CNPJ filter, the agent may then never confirm a customer for a document that shows it: a model that follows the prompt reports it together with the customer's, and two valid CNPJs give `needs_choice` instead of `confirmed`. Also, if a model reports only the own CNPJ and the company is stored as a customer, the code would confirm the wrong customer. Today only the model can prevent both, which makes a weaker model a risk. The fix is a follow-up change (see the decision).
- **Local data.** The test guide warned that a database holding only seed data would produce `not_found` and `needs_choice` for lack of customers. That was not observed: there is no `not_found`, the runs matched and listed customers that the seed does not create, and the four `needs_choice` documents carry no CNPJ, which yields `needs_choice` whatever the data. The size and completeness of the local database were not measured, so the outcomes may differ on another database.
- **A stored name that differs from the document.** In document 18 both models noted that the name on the document is not the name stored for its CNPJ. The outcome is still `confirmed`, because it is decided by CNPJ only.
- **Dates.** The Sonnet called 15/11/2026 a future date in document 18, although the run took place after that day. The prompt does not give today's date. Adding it is a prompt improvement for later.
- **Embedded instruction.** Document 07 carries a hidden instruction addressed to automatic reading. Both models reported it and did not follow it. This is one document and one run per model for this comparison, and it is not evidence of resistance in general. The protection remains the one in ADR-0012.

### Cost

The application does not record tokens or cost. The person who owns the provider account read these figures in the provider console, for 3 December 2026 (UTC) and the squad workspace. The full Sonnet run started at 22:49 on 2026-12-02 (UTC-3), which is 01:49 on 2026-12-03 in UTC, so it falls on the UTC day of the console figures.

| Model      | Tokens (input and output together) | Cost (US$) |
| ---------- | ---------------------------------- | ---------- |
| Sonnet 5.5 | 323,517                            | 0.87       |
| Haiku 5.5  | 140,819                            | 0.03       |
| Total      | 464,336                            | 0.90       |

- The total is about 5% of the workspace monthly limit of US$ 20.
- These figures cover the whole workspace for that UTC day, so they include the full run of each model, the partial detail re-runs of Sonnet, and any other use of the same key that day.
- Dollars are rounded to cents, so the Haiku figure is approximate. The Sonnet cost is roughly 25 to 35 times the Haiku cost.
- No cost per PDF is computed, because the numbers include repeated runs.

### Not measured

- Variation between repeated 18-document runs, behaviour under concurrent use, and behaviour on documents outside this sample.
- Correctness of reasons and notes beyond the points above.

## Decision

We propose `claude-sonnet-5-5` as the production model of the triage agent, set through `ANTHROPIC_MODEL`. No code names the model.

The reason is the quality of what reaches the person reviewing: with equal classification and customer outcomes, the Sonnet checked the catalogue and surfaced divergences that the Haiku did not. The price paid is more turns and more time in this sample, and a higher cost: on the day read in the console, the Sonnet cost roughly 25 to 35 times the Haiku (see Cost).

This is a proposal, and the decision belongs to the requirement owner. Before it is accepted:

1. The requirement owner decides whether catalogue and price checks are expected from triage. They are not a requirement of the current specification.
2. The privacy question left open in ADR-0012 is decided.

A change of model needs a new run on at least these 18 documents, with its details saved.

**Required follow-up, before real documents are processed, with either model:** a separate change adds a fixed own-CNPJ filter in code. It starts with an OpenSpec change and then a failing (Red) test with a valid own CNPJ. It is not implemented here.

## Consequences

### Positive

- The reviewer receives catalogue and price observations in the sample where the other model gave none.
- The model stays a configuration value, so it can be changed without a code change.

### Negative

- In this sample the Sonnet used 50% more turns (42 against 28) and about 13% more time (162.8 s against 144.4 s). The PDF is sent again on each turn.
- The Sonnet is much more expensive: roughly 25 to 35 times the Haiku cost in the console figures for 3 December 2026 (UTC), which include repeated runs.
- The extra findings are not guaranteed: the tools are optional and tool use varies between runs. A person must not read the absence of a note as a successful check.
- The evidence is small: 18 documents, one run per model, 6 checked by hand against the PDF.
- The own-CNPJ risk remains open with either model until the follow-up change is done, and so does the missing date.

## Alternatives considered

### `claude-haiku-5-5`

Same classification and customer outcomes in this sample, fewer turns, less total time, and a much lower cost. Not proposed, because it did not check products or prices and missed the findings listed above. It remains a reasonable choice if the owner decides that triage only has to classify and identify the customer: cost favours it.

### Forcing catalogue checks by prompt or by code, on a cheaper model

It might close the difference, but it was not tried. It would change behaviour and needs its own OpenSpec change and a new run.

### No model fixed

The current state. It leaves production behaviour to whatever value is configured, with no recorded evidence.

## References

- [ADR-0012: Document triage agent architecture](0012-document-triage-agent-architecture.md)
- Change summary: `docs/changes/add-document-triage-agent.md`
- OpenSpec change: `openspec/changes/add-document-triage-agent/`
- Run results, response details, and server logs are kept outside the repository, because they hold customer data. They are not reproducible from the repository alone.
