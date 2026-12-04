---
change_id: add-document-triage-agent
date: 2026-12-03
status: in-progress
owners: []
tags: [triage, ai-agent, pdf, f18, s2-03, rn-10, rn-19]
related_adrs: [ADR-0012, ADR-0013]
openspec_change: openspec/changes/add-document-triage-agent/
---

# Document triage agent

## Objective

Purchase orders, contracts, and scanned photos arrive as PDF files that a person reads, classifies, and matches to a customer by hand. This change adds an endpoint for sellers and sales managers where a read-only AI agent reads one PDF and proposes its classification and its customer, while a person stays in control: nothing read from the document is saved or acted on (`RN-10`, `RN-19`).

## Change made

- **Endpoint.** `POST /api/v1/triage` receives one PDF in the `file` field of a `multipart/form-data` request (10 MiB limit, kept in memory and never written to disk). The request carries exactly one part, the file: the multer limits are `files: 1`, `fields: 0`, and `parts: 1`, so a text field or a second part is refused with `400` and the parser skips it without buffering it, which keeps a request from filling memory with fields. It sits behind `requireRole("SELLER", "MANAGER")`, so the guard runs before the upload is read.
- **Seller portfolio.** A `SELLER` sees only the customers whose `sellerId` is the signed-in user's id; a `MANAGER` sees all customers (`RN-08`, PRD section 4.2). The scope is built from the session on every request and is part of every customer query of the tools and of the decision lookups, before the record limits, so another seller's customer is simply not found. A customer without a seller is hidden from sellers and visible to managers (an assumption, see the open question). `sellerId` is filled by the ERP synchronization (and when a seller account is registered), following the portfolio ADR `docs/adr/0008-customer-portfolio-authorization.md`.
- **Access rule changed from "only ADMIN".** The client's PRD section 4.2 gives "subir documentos na triagem" to the Vendedor and "tudo o que o vendedor pode, para todos os clientes" to the Gerente comercial, US-018 says "Como vendedor ou gerente", and the squad lead confirmed it in person.
- **Module `src/modules/triage`.**
  - `triage.router.ts` handles only HTTP and the upload errors, and checks the file read from the body with `uploadedFileSchema`.
  - `triage.service.ts` orchestrates the request: file check, model availability, agent run, response validation, and the mapping of every outcome to a Problem Details answer.
  - `triage.agent.ts` is the loop. It runs at most 6 model calls under one 60-second deadline passed to every call as an abort signal. A tool or a customer lookup that never finishes is no longer waited for, and a result that became ready only after the deadline is not returned.
  - `triage.tools.ts` offers four read-only tools: `find_customer`, `list_receivables`, `list_products`, and `list_contracts`. Each returns at most 20 rows in a fixed order.
  - `triage.anthropic-client.ts` is the only code that talks to the provider SDK. It sets `maxRetries: 0` and turns provider failures into two safe errors: a rejected document or a generic failure.
  - `triage-customer-decision.ts` and `cnpj.ts` decide the customer outcome in code.
  - `triage.repository.ts` reads the existing tables and the customer lookup. `triage.unread-documents.repository.ts` writes the not-read record.
  - `triage.schemas.ts` and `triage.openapi.ts` hold the Zod schemas that both validate the result and generate `openapi.json`. `scripts/generate-openapi.ts` and `scripts/check-openapi.ts` import `triage.openapi.js`, so the route is in the committed `openapi.json` and `pnpm openapi:check` compares it.
- **The PDF is sent natively to the model** as a base64 document block. The backend has no OCR or text extraction.
- **The customer is decided by code, not by the model.** The model only reports the CNPJs and the customer name written in the document. The code does not check them against the text of the PDF (see the risks). Code keeps valid 14-digit CNPJs and decides `confirmed`, `needs_choice` (at most 10 options), or `not_found`.
- **Additive migration** `20261203180000_s2_03_unread_documents`: the enum `UnreadDocumentReason` (`not_a_pdf`, `unreadable_pdf`) and the table `unread_documents` (`id`, `created_at`, `reason`, `mime_type`, `size_bytes`, `requested_by_id`, with a foreign key to `users`). No applied migration was touched. The folder was first named `20261202120000_s2_03_unread_documents`; it was renamed, with the same SQL, to come after `20261203120000_s2_01_manager_order_drafts` from `develop`. A local database that applied the old name has to be reset.
- **Configuration and wiring.** `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` are optional environment variables. `create-app.ts` builds the provider client from them, or accepts a simulated `triageModel` in tests. Dependencies added: `@anthropic-ai/sdk` 1.15.0, `multer` 2.5.0, `@types/multer` 2.3.0.
- **Privacy details beyond the specification.**
  - A tool name chosen by the model is shown in the steps and in the logs only when it is one of the offered tools. Otherwise it appears as `unknown`. A single function, `safeToolName`, applies this rule in both places.
  - The sweep of the privacy requirements found this leak: the model reads untrusted text and could name a tool after document content.

## Resulting behavior

- A readable PDF answers `200` with `classification` (`order`, `contract`, or `other`), `reason`, `customer` (`outcome`, `match`, `options`), `notes`, and `steps`.
- Exactly one valid CNPJ that matches exactly one customer answers `confirmed`. Several valid CNPJs, several matches, or a name-only match answer `needs_choice`. Nothing found answers `not_found`.
- A request written inside the document, such as a discount, appears only as a note and changes nothing. Computed credit, overdue, or contract status never appear in the result.
- Without credentials the answer is `401`. For `ADMIN` and `FINANCE` it is `403`; `SELLER` and `MANAGER` are accepted. The static administrator token grants nothing here. Both happen before any upload parsing or model call.
- A missing file, a file in another field, more than one file, any text field (before or after the file, with any size), a second part, or a request that is not multipart answers `400` with "Send exactly one PDF file in the field file." The access guard still runs first, so a missing or invalid credential answers `401` and another role answers `403`, even when the request carries extra fields. A file above 10 MiB answers `413`, and `413` wins over `422` and `503`. A file of exactly 10 MiB is accepted.
- A file that is not a PDF (checked by its `%PDF-` signature, whatever its name or declared type) or that is empty answers `422` "The file could not be read.", and one not-read record is saved. A PDF that the provider rejects as unreadable answers the same `422` and is saved as `unreadable_pdf`. A failure to save the record does not change the `422`.
- When no model is configured, a readable PDF answers `503`. The file check happens first, so an unreadable file still answers `422` and is recorded.
- Exceeding 60 seconds answers `504`. A provider failure, six turns without a valid answer, a database failure inside a tool, or a result that breaks the published schema answers `502`. No provider or database message reaches the client. Nothing is recorded on these failures.
- Logs carry only status, duration, number of turns, and tool names. The PDF content, filename, CNPJ, customer name, key, and provider messages never appear in logs, response bodies, response headers, or `openapi.json`.
- The not-read record keeps only the reason, the declared mime type cut at 100 characters, the size, the date, and the requesting user.

## Impact

- **API.** One new route, documented in the generated `openapi.json` with `200`, `400`, `401`, `403`, `413`, `422`, `502`, `503`, and `504`. No existing route changed.
- **Database.** One additive migration (a table, an enum, and a foreign key). Rollback would be a corrective migration that drops the table; the previous code ignores it.
- **Environment and compatibility.** Two optional variables. Environments without them keep working, and only this endpoint answers `503`. The Prisma client was regenerated.
- **Dependencies.** Three packages added, listed above.
- **Security.** Only sellers and sales managers can call it, and a seller reads only their own portfolio. The agent has read-only tools and the customer outcome is decided by code, which limits the effect of prompt injection. The key is used only to build the provider client.
- **Privacy risk, for the requirement owner to assess before real use.** The uploaded PDF, and the customer, receivable, product, and contract rows the tools return, are sent to the model provider (Anthropic). This change does not decide whether that is acceptable for real customer documents.
- **Known risks and observations.**
  - **A manipulated model can make code confirm a customer that the PDF does not name.** A manipulated model can return a CNPJ that is not written in the PDF. The code only checks the check digits and looks the CNPJ up, so it can confirm a real customer that the document never names: nothing compares the CNPJ with the text of the PDF. The mitigation is that triage only suggests: nothing is saved or acted on, and a seller or sales manager sees the result, with its reason and steps, before any later change persists it.
  - **The portfolio rule depends on `Customer.sellerId`.** `sellerId` is filled by the ERP synchronization (and when a seller account is registered), following the portfolio ADR `docs/adr/0008-customer-portfolio-authorization.md`, on which this rule is based. A customer that is not linked is hidden from its seller.
  - **Markdown around the JSON.** A real model may wrap its JSON answer in a markdown code block. That makes the answer invalid, and the corrective retry costs a turn out of the 6. The prompt asks for plain JSON. The later runs with real models do not show how often this happens, because the log does not mark a corrective retry.
  - **"Read-only" is guaranteed by tests, not by the compiler.** The read repository receives the whole database client, so a future edit could add a write without a type error. Tests prove that the offered tools only read.
  - **The company's own CNPJ is not filtered.** No rule in code ignores the CNPJ of DistriLux, and the prompt asks the model to copy every CNPJ written in the document. A document that shows it next to the customer's CNPJ then has two valid CNPJs and answers `needs_choice` instead of `confirmed`. If the model reports only the own CNPJ and the company is stored as a customer, the code confirms the wrong customer. It needs its own follow-up change.
  - **Long PDFs may end in `504`.** No page-count rule exists.
  - **Provider error text may change.** The "unreadable PDF" case is recognized from a `400` whose message mentions the PDF, in one adapter with its own test. An unrecognized failure becomes `502`.
  - **`x-request-id` (pending observation, not changed).** The application copies the `x-request-id` request header into the response and into the logs. This predates this change and applies to all routes. The squad decides whether and how to limit it.
  - **`steps` text.** `reason`, `notes`, and `steps` contain text written by the model, which a person reads and must confirm before anything is saved in a later change.
- **Known limits (recorded in `design.md`, not changed).** The uploaded file and the provider response are checked with Zod (`uploadedFileSchema` in the router, and the response schemas in the adapter); the `as unknown as` cast in `create-app.ts`; `413` beating `400` when two files are sent and the first is too big; a provider `400` about pages recorded as `unreadable_pdf`; and the PDF sent again in every turn, up to 6 times (cost).
- **Model choice and the 18 test PDFs.** The automated validations of this change call no real model. The 18 sample PDFs were run with two real models (Sonnet 5.5 on 2026-12-02, Haiku 5.5 on 2026-12-03). [ADR-0013](../adr/0013-document-triage-production-model.md), proposed, records accuracy, outcomes, duration, turns, and the cost read in the provider console for the whole workspace on 3 December 2026 (UTC). It also requires a follow-up change, an own-CNPJ filter, before real documents are processed. Those runs happened before the role change and the portfolio filter, which are covered by automated tests only.

## Validations executed

Run on 2026-12-03, after the fixes of the independent review (one part only, session credential tests, honest test titles; Windows, Node 24):

| Command                                                                           | Result                                                                      |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `pnpm exec tsc --noEmit`                                                          | exit 0, no errors                                                           |
| `pnpm lint`                                                                       | exit 0, no findings                                                         |
| `pnpm test`                                                                       | `Test Files 47 passed (47)`, `Tests 588 passed (588)`                       |
| `pnpm test:integration`                                                           | `Test Files 28 passed (28)`, `Tests 350 passed (350)`                       |
| `pnpm test:architecture`                                                          | `Tests 3 passed (3)`                                                        |
| `pnpm openapi:check`                                                              | exit 0; `openapi.json` not regenerated, because the contract did not change |
| `pnpm spec:validate`                                                              | `Totals: 23 passed, 0 failed (23 items)`                                    |
| `pnpm exec openspec validate add-document-triage-agent --strict --no-interactive` | `Change 'add-document-triage-agent' is valid`                               |
| `pnpm exec prettier --check --end-of-line auto` on the changed files              | `All matched files use Prettier code style!`                                |

Run afterwards on the same final code (commit `08c3898`):

- `pnpm verify`: exit 0. `Test Files 47 passed (47)`, `Tests 588 passed (588)`; architecture `Tests 3 passed (3)`; `Totals: 23 passed, 0 failed (23 items)`; `openapi:check` and the skills check passed.
- `pnpm test:coverage`: exit 0. `Tests 588 passed (588)`; `All files` (`src/shared` only) 97.56% statements, 95.58% branches, 98.03% functions, 97.48% lines.
- Coverage of `src/modules/triage` (triage unit and integration tests, 11 files, 278 tests): 98.59% statements, 93.91% branches, 100% functions, 98.56% lines.

`pnpm build` and `pnpm test:container` were not run again: no migration, runtime delivery, or Docker behavior changed in this round. The table below is the earlier full run.

Run on 2026-12-03, after the merge of `develop`, the access rule, and the seller portfolio:

| Command                  | Result                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec tsc --noEmit` | no errors                                                                                                                             |
| `pnpm lint`              | no findings                                                                                                                           |
| `pnpm test:coverage`     | `Test Files 47 passed (47)`, `Tests 579 passed (579)`; `All files` 97.56% statements, 95.58% branches, 98.03% functions, 97.48% lines |
| `pnpm test:integration`  | `Test Files 28 passed (28)`, `Tests 339 passed (339)`                                                                                 |
| `pnpm test:architecture` | `Tests 3 passed (3)`                                                                                                                  |
| `pnpm openapi:check`     | passed                                                                                                                                |
| `pnpm spec:validate`     | `Totals: 23 passed, 0 failed (23 items)`                                                                                              |
| `pnpm build`             | exit 0                                                                                                                                |

`pnpm test:container` passed: `20261203120000_s2_01_manager_order_drafts` and the renamed `20261203180000_s2_03_unread_documents` applied on a fresh database, then `Production container smoke test passed.`

`pnpm format:check` exits 1 on this Windows checkout (`Code style issues found in 204 files`) because of CRLF line endings (`core.autocrlf=true`); `pnpm exec prettier --check . --end-of-line auto` passes. Runs used Node 24; the repository asks for Node 22.

Coverage of `src/modules/triage` (all triage unit and integration tests, 11 files, 258 tests): 98.59% statements, 93.91% branches, 100% functions, 98.56% lines. `pnpm test:coverage` itself measures only `src/shared`.

The results below are older: they predate the merge, the access rule, and the portfolio rule.

Run in the final pass of this change, on 2026-12-02:

| Command                                                                           | Result                                                |
| --------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `pnpm exec openspec validate add-document-triage-agent --strict --no-interactive` | `Change 'add-document-triage-agent' is valid`         |
| `pnpm lint`                                                                       | `eslint .` finished without findings                  |
| `pnpm typecheck`                                                                  | `tsc --noEmit` finished without errors                |
| `pnpm test`                                                                       | `Test Files 41 passed (41)`, `Tests 526 passed (526)` |
| `pnpm test:architecture`                                                          | `Test Files 1 passed (1)`, `Tests 3 passed (3)`       |
| `pnpm openapi:check`                                                              | `scripts/check-openapi.ts` finished without errors    |

Run right after the fixes of the independent review (the OpenAPI scripts, the deadline for tools and lookups, and three new tests):

- `pnpm lint`: finished without findings. `pnpm typecheck`: finished without errors.
- `pnpm test`: `Test Files 41 passed (41)`, `Tests 533 passed (533)`.
- `pnpm test:architecture`: `Tests 3 passed (3)`.
- `pnpm openapi:check`: passed, with the triage route now in the committed `openapi.json`.
- `pnpm spec:validate`: `Totals: 20 passed, 0 failed (20 items)`. `openspec validate add-document-triage-agent --strict --no-interactive`: `Change 'add-document-triage-agent' is valid`.
- Integration files run by the author with Docker (`create-app-triage`, the triage repositories, and the not-read table): `Test Files 4 passed (4)`, `Tests 32 passed (32)`. The full `pnpm test:integration` was run later (see below).

Run on the final code, after the review fixes and the last edit of `design.md`:

| Command                                           | Result                                                                                                                                         |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm verify`                                     | exit 0: 533 tests in 41 files, 3 architecture tests, `Totals: 20 passed, 0 failed`, `openapi:check` and skills check passed                    |
| `pnpm test:coverage`                              | exit 0: 533 tests in 41 files; `All files` 97.87% statements, 96% branches, 97.87% functions, 97.8% lines                                      |
| `pnpm build`                                      | exit 0: `tsc --noEmit` and `tsc -p tsconfig.build.json` finished without errors                                                                |
| `pnpm test:container`                             | exit 0: all migrations applied including `20261202120000_s2_03_unread_documents`, `Production container smoke test passed.`, no container left |
| `pnpm format:check`                               | exit 1: `Code style issues found in 233 files` (earlier run)                                                                                   |
| `pnpm exec prettier --check . --end-of-line auto` | exit 0: `All matched files use Prettier code style!` (earlier run)                                                                             |

The `format:check` failure comes from line endings: the working copy on this Windows machine uses CRLF (`core.autocrlf=true`) and Prettier expects LF. With `--end-of-line auto` every file passes. CI checks out on Linux, so this was not reproduced there.

At that time `pnpm test:integration` had not been run in full. The author ran it on 2026-12-02, after the last commit of that time: `Test Files 23 passed (23)`, `Tests 231 passed (231)`. It needs Docker and covers the not-read table, its repository, and the application with the real session guard and database. It has been run again since, see above.

Task 11.2 (2026-12-03, documentation only, so the code gates above were not run again): `pnpm exec prettier --check --end-of-line auto` on the changed files and `pnpm exec openspec validate add-document-triage-agent --strict --no-interactive` passed.

## Still open

None of these is done by this change document.

- **Resolved on 2026-12-04: language of errors.** `AGENTS.md` says errors are in English. The owner decided that the `detail` of every triage Problem Details response is in English, like the `403` of the shared role guard ("Your role does not allow this operation."), which adjusts A4. Only the texts the person reads in the `200` result stay in Brazilian Portuguese (A2). No ADR exception is needed.
- **Sending real documents to the provider is not approved, and nothing in code enforces test-only use.** Setting `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` in any environment turns the endpoint on for real customer documents. Keeping it test-only depends on the people who configure the environment.

- **Owner review (task 1.3).** The artifacts and the assumptions below are not reviewed, although the code is already written.
- **Seller portfolio default.** The squad lead has not yet confirmed it (see the open question below).
- **Own-CNPJ filter.** Not implemented. The proposed model ADR asks for it, in a separate change, before real documents are processed.
- **Production model (ADR 0013).** Proposed only. The decision belongs to the requirement owner.
- **Privacy assessment.** The requirement owner has not decided whether real customer documents may be sent to the provider. This branch also records no decision about sending the test documents used in the model run.
- **ADR 0012.** Proposed; accepting it belongs to the requirement owner and the squad lead.
- **Review, pull request, and archive (tasks 11.3 and 11.4).** Not done. The change is archived only after the pull request is merged and with explicit confirmation.

## Points for the specification owner (task 1.3 checked)

Task 1.3 of `tasks.md`, the owner's review of the artifacts, is checked: the owner confirmed A1 to A10 on 2026-12-04, after the implementation (not before it). The review adjusted A4 (English `detail` texts) and approved choosing the customer on screen only, with saving the choice left for F19. These assumptions are in `design.md` under "Assumptions awaiting owner review" and were needed to write testable scenarios. `design.md` lists the same ten in the same order, as A1 to A10.

- **A1.** The outcome value for "a person must choose" is `needs_choice`; the others are `confirmed` and `not_found`. The customer object is `{ outcome, match, options }`.
- **A2.** `reason`, `notes`, and the step descriptions are written in Brazilian Portuguese, because they are the text the person reads. The `detail` of the error responses is in English (see A4).
- **A3.** A PDF that the provider rejects as unreadable is recorded as not read with reason `unreadable_pdf`; every other failure is not recorded.
- **A4.** The `detail` texts of the error responses are in English, following `AGENTS.md` and like the existing `403` (changed on 2026-12-04 from the first proposal in Portuguese). Texts for the statuses the brief did not word: `400` "Send exactly one PDF file in the field file.", `413` "The file exceeds the 10 MiB limit.", `422` "The file could not be read.", `502` "The triage could not be completed. Try again.", `503` "Triage is not available in this environment.", `504` "Triage exceeded the 60-second limit. Try again."
- **A5.** A missing `ANTHROPIC_API_KEY` is treated like a missing model: `503` after the file check.
- **A6.** The 60-second deadline starts after the file check passes, not when the request arrives.
- **A7.** Customers are not filtered by status, so inactive customers can be options.
- **A8.** A customer without a seller is hidden from sellers and visible to managers.
- **A9.** A seller's outcome is decided only from the customers the seller can see, so a CNPJ shared with a hidden customer can be `confirmed` for the seller's own one.
- **A10.** For a seller, the receivables and contracts of a hidden customer read as an empty list, like those of a customer that has none.

## Open question for the squad lead

**Covered by A8 and A9 (customer portfolio, RN-08), approved by the owner on 2026-12-04:** a seller's triage sees only the customers whose `sellerId` is the seller's id, and a customer without a seller is hidden from sellers and visible to managers.

## Known limits

Found in the independent reviews and recorded, not changed here. The full text is in `design.md`, under "Known limits". Each one is for the squad to decide later.

| Limit                                                         | Effect                                                                                                                                                                                                                                    |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A provider `400` that mentions a PDF is read as unreadable    | A valid PDF over the provider's page limit is reported as "The file could not be read." and saved as `unreadable_pdf`, against the spec rule that a document is not rejected for its page count.                                          |
| A PDF over the model's context window                         | The provider's error does not mention a PDF, so it answers `502` "The triage could not be completed. Try again.". Retrying the same file fails the same way every time, and nothing says that the file is the cause.                      |
| The PDF is sent again at every turn, with no prompt caching   | The input cost of a long PDF is up to about 6 times its size.                                                                                                                                                                             |
| Closing the tab does not stop the work                        | A triage runs up to the 60-second deadline and 6 model calls after the person has gone, and nobody receives the answer.                                                                                                                   |
| Concurrent triages are unbounded                              | Only the global limit of 100 requests per minute per IP applies. Each running triage holds the file, its base64 text, and the request body that the SDK builds at every turn, so many at once can use a lot of memory and provider quota. |
| Provider failures all log as a bare `502`                     | A revoked key, a rate limit, an outage, exhausted turns, and a database failure in a tool cannot be told apart in the logs. A fixed category code with no provider text would fix it without leaking anything.                            |
| The SDK adapter is cast and never tested against the real SDK | `as unknown as AnthropicSdk` turns off the compiler check, and the tests with the environment variables cover only the `503` paths. A request shape that drifts from the SDK passes every test and fails in production as a `502`.        |
| The PDF check requires `%PDF-` at byte 0                      | The format allows the header in the first 1024 bytes, so a real file with leading bytes is refused as `not_a_pdf` with `422` and saved as not read.                                                                                       |

## Related artifacts

- Proposal: `openspec/changes/add-document-triage-agent/proposal.md`
- Design: `openspec/changes/add-document-triage-agent/design.md`
- Tasks: `openspec/changes/add-document-triage-agent/tasks.md`
- Specification: `openspec/changes/add-document-triage-agent/specs/document-triage/`
- Related ADRs: [ADR-0012](../adr/0012-document-triage-agent-architecture.md), proposed, for the agent architecture; [ADR-0013](../adr/0013-document-triage-production-model.md), proposed, for the production model; and [ADR-0008](../adr/0008-customer-portfolio-authorization.md), from `develop`, for the portfolio link.

## Usage

- Set `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` in the backend environment. Both are optional; without them the endpoint answers `503` for a readable PDF.
- Sign in as a seller (who finds only their own customers) or a sales manager and send `POST /api/v1/triage` as `multipart/form-data` with one PDF in the field `file`. The Bearer access token or the session cookie is accepted. The static administrator token is not.
- The result is a proposal only: a person confirms it in a later change before anything is saved.

## Implementation notes

- **ADR assessment.** The record is `0012`, with status Proposed. It was first numbered `0008`; after the merge of `develop`, which uses `0008` to `0010`, and with `0011` taken on another branch, it was renumbered. The ADR for the production model is `0013`.
  - **Deserves an ADR, as one record titled "Document triage agent architecture" (`0012`, Proposed).** It records four choices with real alternatives, and the triggers of `docs/adr/README.md` fire: a durable boundary (the native PDF and the read-only tools), a security and privacy invariant (the customer decided by code, never by the model), and a significant provider and dependency (Anthropic).
    - The PDF goes natively to the model, with no OCR.
    - The customer outcome is decided by code.
    - The agent has only read-only tools.
    - Document data is sent to an external provider.
  - **Does not deserve an ADR; recorded in the design of this change.**
    - The 6-turn cap and the 60-second deadline are local limits that are easy to change.
    - The `multer` memory storage and the 10 MiB limit are a routine implementation detail.
    - The `%PDF-` signature check is a routine implementation detail.
    - The `unread_documents` table is a local, additive, reversible storage choice.
    - The error mapping to Problem Details follows the existing pattern.
    - Logging only status, duration, turns, and tool names applies the existing rule.
    - The Zod and OpenAPI contract follows `AGENTS.md`.
    - `safeToolName` is a local rule.
  - **Not decided here: the production model.** It is recorded separately in ADR-0013, written after the 18-PDF run, and stays proposed until the requirement owner decides.
- The `x-request-id` observation is also recorded in the risks of `design.md`.
- The change is not archived. Archiving happens after the pull request is merged and needs its own explicit confirmation.
