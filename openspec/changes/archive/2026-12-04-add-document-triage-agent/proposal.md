## Why

Purchase orders, contracts, and scanned photos reach DistriLux as PDF files that someone must read, classify, and match to a customer by hand before any work can start (feature F18, task S2-03). An AI agent can read the document, classify it, and propose the customer in seconds, as long as a person stays in control: nothing read from a document may be stored or acted on without a person confirming it (`RN-10`), and the agent may only read data (`RN-19`).

## What Changes

- Add `POST /api/v1/triage`, a multipart upload that receives one PDF and returns a triage result: the classification (`order`, `contract`, or `other`) with its reason, the customer outcome, notes found in the document, and the agent's visible step by step.
- Restrict the endpoint to signed-in sellers and sales managers (`requireRole("SELLER", "MANAGER")`). `ADMIN` and `FINANCE` receive `403`, and a request without a session receives `401`. The client's PRD section 4.2 gives "subir documentos na triagem" to the Vendedor and "tudo o que o vendedor pode, para todos os clientes" to the Gerente comercial, US-018 says "Como vendedor ou gerente", and the squad lead confirmed it in person. This replaces the earlier administrator-only rule of this change.
- Limit what a triage can see by seller portfolio. A `SELLER` sees only the customers whose `sellerId` is the signed-in user's id; a `MANAGER` sees all customers (`RN-08`, PRD section 4.2). This covers the tools and the lookups that decide the match and the options. For a seller, another seller's customer is simply not found. Assumption: a customer without a seller is hidden from sellers and visible to managers.
- Identify the customer by the CNPJ found in the document, with the decision made by code and never by the model: exactly one customer for exactly one valid CNPJ confirms; no CNPJ or several CNPJs return options (at most 10) for a person to choose; nothing found returns `not_found`.
- Treat the document as untrusted data: instructions written inside a PDF are never followed. A request such as a discount is shown only as a note and has no effect.
- Run the agent with read-only tools over the existing customer, receivable, product, and contract data, at most 6 model turns, a final JSON answer validated with Zod, and a hard 60-second limit per triage.
- Return RFC 9457 Problem Details with an English `detail` for every failure, following `AGENTS.md` (the owner decided this on 2026-12-04; the texts the person reads in the `200` result stay in Brazilian Portuguese). A file that is not a readable PDF answers `422` "The file could not be read." and is recorded as not read.
- Add one additive table that records each unreadable file (identifier, date, reason, mime type, size, requesting user). The PDF and its content are never stored.
- Add the optional environment variables `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`. The key lives only in the backend. Without a configured model the endpoint answers `503`, but only after the file check.
- Add the approved dependencies `@anthropic-ai/sdk` and `multer` (and `@types/multer`).

### In Scope

- The `document-triage` capability: upload, classification, customer identification, step by step, error contract, not-read record, and the privacy and security rules around them.
- The `triage` module with its router, agent, read-only tools, and prompt, tested with a simulated model.
- An additive Prisma migration for the not-read record, and the OpenAPI contract generated from the same Zod schemas.

### Out of Scope (Non-Goals)

- Saving anything read from a document, or any confirmation flow that persists it (`RN-10`): this change only proposes.
- Creating orders from a document (sprint 3).
- Any write tool for the agent, and any computation of credit, overdue, or contract status (`RN-19`, sprint 3).
- The web screen.
- OCR in the backend: the PDF is sent natively to the model.
- Page-count enforcement: only the 60-second limit applies, so a PDF with more than 3 pages may end in `504`.
- Choosing the production model through an ADR and running the 18 test PDFs.

## Capabilities

### New Capabilities

- `document-triage`: Triage, for sellers and sales managers only, of an uploaded PDF by a read-only AI agent, covering classification with a reason, code-confirmed customer identification, visible steps, safe handling of untrusted document content, the error contract, and the record of unreadable files.

### Modified Capabilities

<!-- None: no existing requirement changes. Role checks reuse role-authorization as it is. -->

## Impact

- **Business:** A seller or sales manager uploads a PDF and gets, in under a minute, a proposed classification, a customer proposal or a short list to choose from, and the reasoning to check. Nothing is saved from the document, so a wrong reading costs nothing until a person confirms it in a later change.
- **API:** New `POST /api/v1/triage` (`multipart/form-data`, one `file` field, 10 MiB limit) with `200`, `400`, `401`, `403`, `413`, `422`, `502`, `503`, and `504` responses, all documented in the generated `openapi.json`. No existing route changes.
- **Database / Migrations:** One additive migration creating the not-read table. Applied migrations stay untouched.
- **Security:** The model key exists only in backend configuration and never appears in a response, log, or error. Agent tools are read-only and the customer decision is made by code, which limits the effect of prompt injection. Only sellers and sales managers can call the endpoint.
- **Seller portfolio:** A `SELLER` sees only the customers whose `sellerId` is the signed-in user's id; a `MANAGER` sees all customers (`RN-08`, PRD section 4.2). `sellerId` is filled by the ERP synchronization (and when a seller account is registered), following the portfolio ADR `docs/adr/0008-customer-portfolio-authorization.md`, on which this rule is based. **For the squad lead, confirm this default or change it:** a seller's triage sees only the customers whose `sellerId` is the seller's id, and a customer without a seller is hidden from sellers and visible to managers.
- **Privacy risk (for the requirement owner to assess before real use):** The uploaded PDF, and the customer, receivable, product, and contract records the tools return, are sent to the model provider (Anthropic). The change does not decide whether this is acceptable for real customer documents.
- **Observability:** Logs carry only status, duration, turn count, and tool names, never document content, filenames, CNPJs, names, or any personal data.
- **Documentation:** OpenSpec artifacts under `openspec/changes/add-document-triage-agent/`; at closure, `docs/changes/add-document-triage-agent.md` and an ADR evaluation for the agent architecture.
- **Dependencies:** `@anthropic-ai/sdk` 1.15.0, `multer` 2.5.0, and `@types/multer` 2.3.0 (already installed). `.env.example` already lists `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`.
