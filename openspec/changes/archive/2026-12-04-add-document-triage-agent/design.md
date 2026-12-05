## Context

See `proposal.md` for motivation and `specs/document-triage/spec.md` for the observable behavior. This document explains how to build it inside the existing architecture.

- The data the agent reads already exists: `Customer` (`erpId`, `name`, 14-digit `cnpj` guaranteed by the ERP schema), `Receivable`, `Product`, and `Contract` in `prisma/schema.prisma`. The `contracts`, `erp-sync`, `authentication`, and `user-administration` modules exist, and modules must not import each other.
- Role-restricted routes are wired in `src/app/create-app.ts` with `requireRole(...)`, built by `createRoleGuard` in the authentication module. The guard accepts one or more roles. Routers receive it as an injected handler, and so does the triage router.
- Errors are RFC 9457 through `HttpProblem` and `problemHandler` in `src/shared/http/problem.ts`. OpenAPI is generated from Zod schemas (`@asteasolutions/zod-to-openapi`).
- Environment variables are validated in `src/shared/config/env.ts`. `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` are optional there, with empty strings read as not configured (Red tests already exist in `env.test.ts`).
- `@anthropic-ai/sdk` 1.15.0, `multer` 2.5.0, and `@types/multer` 2.3.0 are approved and installed.

## Goals / Non-Goals

**Goals:**

- Keep every decision that matters (customer confirmation, error mapping, limits, what is stored) in plain code that unit tests exercise with a simulated model, so the model can be replaced or misbehave without changing the rules.
- Keep the module isolated: `src/modules/triage` depends only on `src/shared`, and `src/app` wires it.
- Make a misbehaving or manipulated model unable to do harm: it can only read, and the customer outcome is decided by code from what the document says. Residual risk: the model reports the CNPJs, and nothing checks them against the PDF (see Risks).

**Non-Goals:**

- A read-only database role for the agent tools. The tools expose only read queries by construction; a dedicated database role is a separate hardening step.
- Streaming the step by step while the agent works. Steps are returned with the final result.
- Retries of a failed triage on the server side. The client is told to try again.
- Choosing the production model. Until the later ADR, the model name is whatever `ANTHROPIC_MODEL` holds.

## Decisions

### D1: One module with injected ports; reads go through shared database access

- **Choice:** Create `src/modules/triage` with `triage.router.ts` (HTTP only), `triage.agent.ts` (the loop), `triage.tools.ts` (the four read tools), `triage.prompt.ts` (system prompt text), `triage.agent.test.ts` (loop tests with a simulated model), plus schemas, a service that orchestrates the request, a customer-resolution function, a read-only repository over the shared Prisma client, a repository for the not-read record, and the OpenAPI registration, all with kebab-case names and no barrel files. The agent receives a model-client interface and the tools receive a read-only repository interface; `src/app` creates the real implementations (Anthropic SDK client, Prisma) and injects them. Tests inject a scripted model.
- **Rationale:** `AGENTS.md` forbids instantiating external libraries inside controllers and use cases and forbids module-to-module imports. "Use the existing modules" is met by reading the existing tables, not by importing the `contracts` module.
- **Alternatives rejected:** Importing the contracts or erp-sync repositories (breaks module isolation); calling the HTTP endpoints of other modules from the tools (couples the agent to routes and sessions); one large file for agent, tools, and prompt (mixes responsibilities).

### D2: Request pipeline and order of checks

- **Choice:** Router order: access guard (`SELLER` or `MANAGER`, see D12) → upload parsing with `multer` memory storage (`limits: { fileSize: 10 MiB, files: 1, fields: 0, parts: 1 }`, field `file`) → file check → model availability → agent run → response validation. `multer` errors map to Problem Details: missing or extra file `400`, any text field or second part `400` (the request carries exactly one part, the file, so the parser skips extra data without buffering it and a request cannot fill memory with fields), size limit `413`. The file check reads the content: a PDF must start with the `%PDF-` signature, and an empty or unmatched content is `not_a_pdf`. The declared mime type is stored as sent by the client (truncated to 100 characters) and is never trusted for the decision. The model-availability check comes after the file check, as the owner decided, so a bad file is always recorded.
- **Rationale:** The order is observable behavior in the spec. Checking by signature defeats a PNG named `order.pdf`. Memory storage avoids writing documents to disk, which supports "the PDF is never stored".
- **Alternatives rejected:** Disk storage (leaves document copies on the server); trusting `Content-Type` or the extension (trivially forged); checking the model before the file (a misconfigured environment would hide unreadable-file records).

### D3: The PDF goes to the model natively

- **Choice:** The PDF bytes are sent to the model as a base64 `document` content block in the first user message. No OCR or text extraction exists in the backend.
- **Rationale:** Scanned photos have no text layer; native reading handles text and images in one path and removes a dependency. The 10 MiB upload cap keeps the request under the provider's file limits. The provider rejecting a PDF maps to `unreadable_pdf` (D8).
- **Alternatives rejected:** Local OCR plus text prompts (new dependency, worse accuracy on photos, more code); page splitting (not needed, and page counts are not enforced).

### D4: Customer confirmation is code, not model output

- **Choice:** The model's final answer carries `classification`, `reason`, `notes`, and the extracted identifiers `cnpjs` (list of strings as written in the document) and `customerName` (string or null), plus nothing that states a customer decision. A pure function then decides the outcome:
  1. Normalize each CNPJ to digits, keep only 14-digit values with valid check digits, remove duplicates.
  2. Exactly one valid CNPJ: look up customers by those digits. One customer → `confirmed`; several → `needs_choice`; none → `not_found`.
  3. Two or more valid CNPJs: look up customers by any of them. At least one → `needs_choice` (never `confirmed`); none → `not_found`.
  4. No valid CNPJ: search by name with case-insensitive containment, no accent folding. At least one match → `needs_choice`; none, or a blank name → `not_found`.

  Options are the matches ordered by `name` then `erpId`, cut at 10. `match` is filled only for `confirmed`.

- **Rationale:** RN-10 and the prompt-injection requirement need a decision that does not take the model's word about the customer. The model can still help by querying customers (the find customer tool) to reason, but the outcome never depends on a customer claim, only on the CNPJs and the name it reports. Those reports are not verified against the PDF (see Risks). The ERP guarantees 14-digit CNPJs, so equality on digits is correct and uses the existing `cnpj` index.
- **Alternatives rejected:** Letting the model return the customer id (a document could steer it); fuzzy name matching (surprising matches, needs its own spec); confirming a unique name match (the owner decided it is never confirmed).

### D5: Read-only tools, limited and stable

- **Choice:** Four tools, each with a Zod input schema and a Zod output schema: `find_customer` (by CNPJ digits or name fragment), `list_receivables` (by customer id), `list_products` (by description fragment), and `list_contracts` (by customer id). Each returns at most 20 rows with a fixed order (customers by name then `erpId`; receivables by due date then `erpId`; products by description then `erpId`; contracts by start date then number) and the raw stored fields only. No tool computes credit, overdue, or contract status (`RN-19`), and no tool writes. An invalid call or unknown tool name returns an error result to the model and the loop continues.
- **Rationale:** The tools give the model context to describe a document (for example that an order's customer has contracts) while the rules stay in code. A fixed order makes the 20-record cut reproducible and testable. The result shown to the user never includes tool rows, only the steps that describe the calls.
- **Alternatives rejected:** One generic query tool (too powerful and hard to bound); tools returning computed status (belongs to sprint 3 and would repeat rules in two places); no tools at all (the owner wants queries visible in the step by step).

### D6: Agent loop, turns, and the final answer

- **Choice:** The loop sends the PDF and the system prompt, then repeats: call the model; if it asks for tools, run them and send the results; if it answers without tools, parse the text as JSON and validate it with Zod. An invalid answer is sent back with a short corrective message that names the failing fields without echoing document content, and counts as a turn like any other. A hard cap of 6 model calls applies. After the 6th call without a valid answer, the service answers `502`. The system prompt declares that the document is untrusted data, that requests inside it go to `notes` only, and that the model has no authority to decide the customer.
- **Rationale:** Counting every model call as a turn is the simplest rule to test and bounds cost. Instructions in the prompt reduce, but never are, the protection: D4 and D5 are the real defenses.
- **Alternatives rejected:** A forced "submit answer" tool (adds a pseudo-tool to the read-only set); letting corrective retries not count (unbounded cost); repairing invalid JSON in code (hides model errors and risks wrong data).

### D7: One 60-second deadline for the whole triage

- **Choice:** The deadline starts after the file check and is shared by all turns and tools. It is enforced with an abort signal passed to every model call, with SDK automatic retries disabled so the deadline cannot be exceeded. A tool or a customer lookup that does not finish is no longer waited for: the wait is cut by the same signal, and a result that became ready only after the deadline is never returned. When it fires, the service answers `504`. No page-count rule exists, so a long PDF may end in `504`.
- **Rationale:** A single hard limit is simple and honest about the real cost of long documents. Abort on the model call stops spending after the deadline.
- **Alternatives rejected:** A per-turn timeout (total time would be unbounded); enforcing 3 pages (the owner decided not to, and it would require parsing the PDF).

### D8: Error mapping and the not-read record

- **Choice:** One mapping function turns outcomes into `HttpProblem` values with the English `detail` texts in the spec, with no provider message ever passed through. Mapping: bad upload `400`; over size `413`; not a PDF or provider-rejected PDF `422` plus a record; no model or key `503`; deadline `504`; 6 turns exhausted, provider failure, or a result that fails response validation `502`. How the provider's "invalid PDF" error is recognized is isolated in the Anthropic client adapter so the rule can be tested with a simulated provider error. If writing the not-read record fails, the response is still the `422` and the failure is logged without file data, because the refusal is the user-visible contract.
- **Rationale:** Keeping the mapping in one place makes the contract auditable and prevents leaking provider text or stack traces.
- **Alternatives rejected:** Letting SDK errors reach the generic error handler (could leak provider messages); `500` when recording fails (hides the real refusal reason).

### D9: Additive table for files not read

- **Choice:** A new Prisma model `UnreadDocument` mapped to `unread_documents` with `id` (uuid), `createdAt`, `reason` (`not_a_pdf` or `unreadable_pdf`, stored as a database enum), `mimeType` (text, at most 100 characters), `sizeBytes` (integer), and `requestedById` (foreign key to `User`). A new migration named `20261203180000_s2_03_unread_documents` creates it; no applied migration is touched. No content, filename, or bytes column exists.
- **Rationale:** The owner wants the record to prove what was refused without keeping documents. An enum keeps the reason set closed.
- **Alternatives rejected:** Storing the filename (can carry personal or customer data); a general audit log (out of scope); logging only (the record must be queryable).

### D10: Logging and secrets

- **Choice:** The agent and service log through the existing logger only the HTTP status, the duration, the number of turns, and tool names. The key is read from validated environment and passed only to the Anthropic client constructor. Existing redaction stays, and new tests assert that sentinel strings from a fake document and the fake key never appear in captured logs, responses, or the OpenAPI document.
- **Rationale:** Meets the privacy and "key only in the back" requirements with tests that can fail.
- **Alternatives rejected:** Debug logging of prompts for diagnosis (would store document content).

### D11: Contract through Zod and OpenAPI

- **Choice:** Request file part rules, the model's final answer, tool inputs and outputs, and the HTTP result are Zod schemas. The HTTP result schema is parsed before sending; a parse failure becomes `502`. The OpenAPI registration adds the multipart request body and the listed Problem Details responses, with the summary "Classify an uploaded PDF and propose its customer (sellers and managers only)", the `401` description "Session credentials are required", and the `403` description "Seller or manager role is required", and `openapi.json` is regenerated, never edited by hand.
- **Rationale:** One source of truth for validation and documentation, as required by `AGENTS.md`.
- **Alternatives rejected:** Hand-written OpenAPI fragments (drift risk).

### D12: Sellers and sales managers use triage

- **Choice:** The route is guarded with `requireRole("SELLER", "MANAGER")`. `ADMIN` and `FINANCE` receive `403`; a request without a valid session receives `401`. The static administrator token still grants nothing.
- **Rationale:** The client's PRD section 4.2 gives "subir documentos na triagem" to the Vendedor and "tudo o que o vendedor pode, para todos os clientes" to the Gerente comercial, US-018 says "Como vendedor ou gerente", and the squad lead confirmed it in person.
- **Alternatives rejected:** Keeping the administrator-only rule (contradicts the PRD and US-018); also allowing `ADMIN` or `FINANCE` (neither source gives them this action).
- **Trade-off:** More people can call the endpoint. What a seller can reach through it is limited by D13. This is part of ADR 0012.

### D13: A seller's triage is limited to the seller's portfolio

- **Choice:** A `SELLER` sees only the customers whose `sellerId` is the signed-in user's id; a `MANAGER` sees all customers (`RN-08`, PRD section 4.2). The scope is built for each request from the session identity, never from the request or from anything the model says, and has two forms: all customers, or one seller's id. It is bound when the two read paths are created (`createTriageReadRepository(database, scope)` for the tools and `createCustomerLookup(database, scope)` for the decision), so no method can be called without it. The filter is part of each database query, before the record limits. Receivables and contracts are filtered through their customer. Products are not customer data and are not filtered.
- **Where it is built:** the router passes the session identity to the service. `createPortfolioTriageService` turns it into the scope (`MANAGER` reads all; any other role only its own portfolio, so an unexpected role never reads more) and builds the tools and the lookup for that request through a factory injected by `src/app`. `src/shared/database/customer-portfolio.ts` keeps `sellerId` up to date and has no read filter, so the filter lives in the triage repository.
- **Rationale:** `RN-08` and PRD section 4.2. Filtering in the query keeps another seller's rows out of the process, so they cannot reach the model or the response. Filtering before the limits keeps other sellers' rows from pushing the seller's own out of the first results.
- **Alternatives rejected:** Asking the model to respect the portfolio (the document is untrusted); filtering the result after the lookups (the model would already have read the rows, and limits would be applied to the wrong set); a scope argument chosen by each caller of each method (easy to forget); comparing `erpSellerName` at read time (the name match belongs to the portfolio reconciliation, which fills `sellerId`; a second rule could disagree with it).
- **Compatibility:** This replaces the note of 2026-11-29 in `openspec/changes/s1-04-user-administration/tasks.md` (filter by `erpSellerName`), as the later portfolio ADR on `develop` does. `sellerId` is filled by the ERP synchronization (and when a seller account is registered), following the portfolio ADR `docs/adr/0008-customer-portfolio-authorization.md`, on which this rule is based.

## Risks / Trade-offs

- [Documents and customer records go to a third-party provider] → For the requirement owner to assess before real use. Only sellers and sales managers can call the endpoint, only the data the tools return is shared, and the key is server-side. The change does not decide acceptability.
- [Prompt injection through the PDF] → The model cannot write, the outcome is decided by code, and its output is validated and limited to the documented fields. Residual risk: a manipulated model can write misleading `reason`, `notes`, or `steps` text, which a person reads and must confirm before anything is saved in a later change.
- [Model answers drift from the schema] → Turn-limited retry with corrective feedback and `502` after 6 turns; the loop is tested with scripted models.
- [Long PDFs end in `504`] → Accepted by the owner. The client can retry; nothing was saved.
- [A real model may wrap the JSON answer in a markdown code block] → D6 requires the final answer to be plain JSON, so a fenced answer would count as invalid and consume a turn, and a model that always fences would end in `502`. To verify in the round with the 18 test PDFs (measure how often it happens per candidate model). The system prompt already asks for JSON only, with no markdown. If it happens in practice, tolerating a single surrounding code fence must first become a spec change; the tests are not changed before that evidence exists.
- [Provider error text for "bad PDF" may change] → Isolated in one adapter with a test; an unrecognized failure becomes `502`, never a wrong `422`.
- ["Read-only" is guaranteed by tests, not by the compiler] → The read repository receives the whole `Database` type, which also exposes write methods. Today the guarantee comes from the integration test that spies on every database call and checks that only read operations run and no row changes. A future hardening can pass only a read-only `Pick` type of the four tables, so a write would not compile. It is not done here to keep the cycle small.
- [Cost abuse] → Only sellers and sales managers, a 10 MiB limit, a 6-turn cap, and the 60-second limit bound the cost per request. No per-user rate limit is added here.
- [Name search returns noise for short fragments] → The person chooses among at most 10 options and nothing is confirmed from a name.
- [A manipulated model can make code confirm a customer that the PDF does not name] → A manipulated model can return a CNPJ that is not written in the PDF. The code only checks the check digits and looks the CNPJ up, so it can confirm a real customer that the document never names: nothing compares the CNPJ with the text of the PDF. The mitigation is that triage only suggests: nothing is saved or acted on, and a seller or sales manager sees the result, with its reason and steps, before any later change persists it. This is not changed here.
- [`sellerId` may be empty or out of date] A seller then finds fewer customers than they should, never more, as long as the links are correct. A wrong link would show another seller's customer. The links are kept by the portfolio reconciliation (ADR 0008), not by triage.
- [The document itself can name another seller's customer] The PDF is sent to the model whole, and `reason` and `notes` are model text, so they can repeat what the uploader's own document says. No stored data of a hidden customer is added to it.
- [Pending observation: `x-request-id` echoed from the client] The application copies the `x-request-id` request header into the response and into the logs. This predates this change and applies to all routes, not only triage. It was not changed here; the squad decides whether and how to limit it.

## Known limits

These were found in an independent review and are recorded, not changed here. Each one is for the squad to decide later.

- **The provider response is now validated with Zod** in `triage.anthropic-client.ts` (a list of blocks; a `text` or `tool_use` block must be complete, a block of another type is ignored). Anything malformed becomes a generic provider failure (`502`) with a fixed message that repeats nothing the provider sent. It was a known limit until a review flagged it.
- **The upload is now validated with Zod** (`uploadedFileSchema` in `triage.schemas.ts`: content, declared type, and size, checked in the router before the service). It was a known limit until a review flagged it. The declared mime type is still free text, cut at 100 characters before it is recorded.
- **`as unknown as AnthropicSdk` in `create-app.ts`.** The real SDK client does not match the small `AnthropicSdk` interface by type, so a cast joins them. A change in the SDK signature would not be caught by the compiler. **Effect:** the adapter is never tested against the real SDK (the tests with the environment variables cover only the `503` paths), so a request shape that drifts from the SDK compiles, passes every test, and fails in production as a `502`.
- **`413` beats `400` when two files are sent and the first is too big.** Checked: a first file above 10 MiB answers `413`, while a too big second file answers `400`. Both are refusals, but the status depends on the file order.
- **A provider `400` about pages is recorded as `unreadable_pdf`.** The adapter treats any `400` whose message mentions a PDF as an unreadable document, so a limit on the number of pages (or any other PDF limit) is stored and answered as `422` like a corrupted file. **Effect:** a valid PDF over the provider's page limit is reported to the person as unreadable ("The file could not be read.") and saved as `unreadable_pdf`, which also contradicts the spec rule that a document is not rejected for its page count.
- **A PDF over the model's context window answers a `502` that repeats forever.** The provider's error for a prompt that is too long does not mention a PDF, so it is classified as a generic provider failure. **Effect:** the person sees "The triage could not be completed. Try again.", but retrying the same file fails the same way every time, and nothing tells them that the file is the cause.
- **Cost: the PDF is sent again in every turn.** The first message holds the document and the conversation is sent whole at each model call, so a triage of up to 6 turns sends the same PDF up to 6 times. **Effect:** there is no prompt caching, so the input cost of a long PDF is up to about 6 times its size.
- **Closing the tab does not stop the work.** The abort controller of the triage is not linked to the closing of the request. **Effect:** a person who closes the tab or loses the connection after 5 seconds still pays for a triage that runs up to the 60-second deadline and up to 6 model calls, and nobody receives the answer.
- **Concurrent triages are unbounded.** Only the global limit of 100 requests per minute per IP applies. **Effect:** each running triage holds the file (up to 10 MiB), its base64 text (about 13.3 MB), and the request body that the SDK builds again at every turn, so many triages at once can use a lot of memory and spend the provider quota. A limit per user or a queue is a later decision.
- **Stuck work keeps running after the deadline.** When the 60-second deadline cuts the wait for a stuck tool or customer lookup, that work keeps running in the background and triage only stops waiting for it.
- **No check of the CNPJ against the PDF.** See the risk above.
- **Provider failures all log as a bare `502`.** An authentication error (a revoked key), a rate limit, a provider outage, six turns without a valid answer, and a database failure inside a tool all end as `status: 502` with the same fixed text. **Effect:** whoever reads the logs cannot tell a revoked key from an outage, and the logs must stay free of provider messages. A fixed category code, with no provider text, would add this without leaking anything; it is not added here.
- **The PDF check requires `%PDF-` at byte 0.** The PDF format allows the header anywhere in the first 1024 bytes. **Effect:** a real file with some leading bytes (for example from an export or a mail gateway) is refused as `not_a_pdf` with `422` and is saved as not read, although a reader would open it.

## Migration Plan

1. Add the `UnreadDocument` model and `reason` enum to `prisma/schema.prisma` and create `20261203180000_s2_03_unread_documents` (dated after the latest migration of `develop`) with the repository's migration command; the migration only creates a table, an enum, and a foreign key.
2. Regenerate the Prisma client. Deploy applies the migration before the new code starts serving the endpoint.
3. Rollback: the table is new and unused by other features, so the previous code ignores it. A corrective migration would drop it if it ever had to go; no applied migration is edited.
4. Environments without `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` keep working: only this endpoint answers `503`.

## Open Questions

- **Resolved on 2026-12-04: language of errors.** `AGENTS.md` says errors, comments, and documentation are written in English. The owner decided that the `detail` of every triage Problem Details response is in English, like the `403` of the shared role guard ("Your role does not allow this operation."), which adjusts assumption A4. Only the texts the person reads in the `200` result (`reason`, `notes`, the step descriptions) stay in Brazilian Portuguese (assumption A2). No ADR exception is needed.
- **For the owner: sending real documents to the provider is not approved.** The assessment is still open (ADR 0012). Nothing in code enforces test-only use: setting `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` in any environment turns the endpoint on for real customer documents. Keeping the endpoint test-only today depends on the people who configure the environment.
- **Covered by assumptions A8 and A9 (customer portfolio, RN-08), approved by the owner on 2026-12-04:** a seller's triage sees only the customers whose `sellerId` is the seller's id, and a customer without a seller is hidden from sellers and visible to managers.

## Assumptions awaiting owner review

These choices were needed to write testable scenarios and are not stated in the task brief. Each is easy to change before implementation starts. They are numbered A1 to A10 in the order below.

**Owner review:** the owner (squad lead) reviewed and approved A1 to A10 in chat on 2026-12-04. The review happened after the implementation, not before it. The owner adjusted A4 (English `detail` texts) and answered that the customer is chosen on screen only, with saving the choice left for F19 (see the spec Non-goals).

- The outcome value for "a person must choose" is named `needs_choice`; the others are `confirmed` and `not_found`. The customer object is `{ outcome, match, options }`.
- `reason`, `notes`, and the step descriptions are written in Brazilian Portuguese, because they are the text the person reads. The `detail` of the error responses is in English (see A4).
- A PDF that the provider rejects as unreadable is recorded as not read with reason `unreadable_pdf` (the brief says it returns `422` but not whether it is recorded). Every other failure is not recorded, which also resolves "nothing is saved on failures" against "unreadable file recorded as not read".
- The `detail` texts of the error responses are in English, following `AGENTS.md` and like the existing `403` (changed on 2026-12-04 from the first proposal in Portuguese). Texts for the statuses the brief did not word: `400` "Send exactly one PDF file in the field file.", `413` "The file exceeds the 10 MiB limit.", `422` "The file could not be read.", `502` "The triage could not be completed. Try again.", `503` "Triage is not available in this environment.", `504` "Triage exceeded the 60-second limit. Try again."
- A missing `ANTHROPIC_API_KEY` is treated like a missing model: `503` after the file check.
- The 60-second deadline starts after the file check passes, not at request arrival.
- Customers are not filtered by status (inactive customers can be options).
- A customer without a seller is hidden from sellers and visible to managers.
- A seller's outcome is decided only from the customers the seller can see. So a CNPJ shared with a hidden customer can be `confirmed` for the seller's own one.
- For a seller, the receivables and contracts of a hidden customer read as an empty list, the same as for a customer that has none.
