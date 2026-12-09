---
title: ADR-0012
status: proposed
date: 2026-12-02
owners: []
tags:
  - triage
  - ai-agent
  - privacy
  - security
supersedes: null
superseded_by: null
---

# 0012: Document triage agent architecture

## Context

Purchase orders, contracts, and scanned photos reach DistriLux as PDF files that a person reads, classifies, and matches to a customer by hand. The change `add-document-triage-agent` adds `POST /api/v1/triage`, where an AI agent reads one PDF and proposes its classification and its customer.

Four forces shape the architecture:

- The document is untrusted. It can contain instructions written to manipulate the model, such as a discount request.
- Nothing read from a document may be stored or acted on without a person confirming it (`RN-10`), and the agent may only read data (`RN-19`).
- Scanned photos have no text layer.
- Reading the document needs a model run by an external provider (Anthropic), so document content leaves the system.

These choices cut across the module, the data contract, and the privacy posture of the product, and they are hard to reverse once other features depend on them. That is why they are recorded here and not only in the change.

## Decision

We adopt four decisions as one architecture. Future changes must preserve them unless a new ADR supersedes this one.

1. **The PDF goes to the model natively.** The PDF bytes are sent as a base64 document block. The backend has no OCR and no text extraction, and the file stays in memory and is never stored.
2. **The customer outcome is decided by code, never by the model.** The model only reports what the document says: the CNPJs and the customer name as written. A pure function keeps valid 14-digit CNPJs and decides `confirmed`, `needs_choice` (at most 10 options), or `not_found`. The model never states a customer decision. It does report the CNPJs, and code does not check them against the text of the PDF.
3. **The agent has only read-only tools.** There are four, each limited to 20 rows in a fixed order: `find_customer`, `list_receivables`, `list_products`, and `list_contracts`. They return stored rows and never a computed credit, overdue, or contract status. No write tool exists.
4. **Document data goes to an external provider, under limits.**
   - The uploaded PDF, and the customer, receivable, product, and contract rows that the tools return, are sent to Anthropic.
   - Access is limited to sellers and sales managers (`SELLER` and `MANAGER`); `ADMIN` and `FINANCE` are refused. The client's PRD section 4.2 gives "subir documentos na triagem" to the Vendedor and "tudo o que o vendedor pode, para todos os clientes" to the Gerente comercial, US-018 says "Como vendedor ou gerente", and the squad lead confirmed it in person.
   - A `SELLER` sees only the customers whose `sellerId` is the signed-in user's id; a `MANAGER` sees all customers (`RN-08`, PRD section 4.2). The restriction comes from the session, is applied in the database queries of both the tools and the decision lookups, and so keeps other customers' stored data away from the model and the response. A customer without a seller is hidden from sellers and visible to managers.
   - The upload is limited to 10 MiB, the loop to 6 model calls, and the whole triage to 60 seconds. The SDK does not retry on its own.
   - The key exists only in backend configuration. Without it the endpoint answers `503`.
   - Logs carry only status, duration, turns, and tool names. A tool name that is not one of the offered tools is shown as `unknown`.

**For the squad lead, confirm this default or change it:** a seller's triage sees only the customers whose `sellerId` is the seller's id, and a customer without a seller is hidden from sellers and visible to managers.

Whether sending real customer documents to the provider is acceptable has **not** been decided. The owner of the requirement still has to assess it before real use.

## Consequences

### Positive

- A manipulated model cannot write anything and cannot state a customer. The effect of prompt injection is limited to the text of `reason`, `notes`, and `steps`, and to the CNPJs it reports, which a seller or sales manager sees in the result.
- Scanned photos and text PDFs follow one path, and the backend has no OCR dependency.
- The provider is hidden behind one adapter, so a provider failure maps to a safe `502` and no provider message reaches a client or a log.
- The customer rules are pure code, easy to test and independent of the model chosen later.

### Negative

- **Privacy.** The PDF and the rows returned by the tools leave the system. This is a real risk for the requirement owner to assess before real use. Until then the endpoint should be treated as test-only for real customer documents.
- The agent depends on a third-party service and its availability, cost, and file limits. A long PDF may end in `504`, because no page-count rule exists.
- A real model may wrap its JSON answer in a markdown code block. The answer is then invalid, and the corrective retry costs a turn out of the 6.
- "Read-only" is guaranteed by tests and not by the compiler, because the read repository receives the whole database client.
- **Residual risk: the reported CNPJ is not verified.** A manipulated model can return a CNPJ that is not written in the PDF. The code only checks the check digits and looks the CNPJ up, so it can confirm a real customer that the document never names: nothing compares the CNPJ with the text of the PDF. The mitigation is that triage only suggests: nothing is saved or acted on, and a seller or sales manager sees the result, with its reason and steps, before any later change persists it.
- **The company's own CNPJ is not filtered.** No rule in code ignores the CNPJ of DistriLux. A document that shows it next to the customer's CNPJ answers `needs_choice` instead of `confirmed`, and if only the own CNPJ is reported and the company is stored as a customer, the wrong customer is confirmed. A filter in code is a follow-up change that keeps the customer outcome decided by code.
- **The portfolio limit depends on `Customer.sellerId`.** `sellerId` is filled by the ERP synchronization (and when a seller account is registered), following the portfolio ADR `docs/adr/0008-customer-portfolio-authorization.md`, on which this rule is based. A missing link hides a customer from its seller, and a wrong link would show it to another one.
- A new write capability, or sending more data to the provider, needs a new ADR and cannot be added as a routine change.

## Alternatives considered

### Local OCR or text extraction before the model

A new dependency, worse accuracy on photos, and more code. Rejected for the native PDF.

### Letting the model return the customer id

A document could steer the model to the wrong customer. Rejected, because the outcome must not depend on a claim of the model.

### One generic query tool, or tools that return computed status

A generic tool is too powerful and hard to bound. Computed status would repeat rules that belong to a later sprint. Rejected for four narrow read tools.

### A local or self-hosted model, to keep documents inside the system

It would remove the privacy risk, but it was not evaluated in this change. It stays an open option if the owner decides the provider is not acceptable.

## References

- Later decision: [ADR-0018](0018-record-triage-agent-runs.md) adds a stored record of each agent run, without document content, and ends a triage after two invalid answers in a row. It does not change the four decisions above.
- Change summary: `docs/changes/add-document-triage-agent.md`
- Portfolio rule: [ADR-0008](0008-customer-portfolio-authorization.md), customer portfolio authorization
- OpenSpec change: `openspec/changes/add-document-triage-agent/` (decisions D3, D4, D5, D7, D10)
- Pending: the production model is not chosen here. A later ADR (0013) records it, with the run against the 18 test PDFs. It is still proposed, on the branch `S2-03-model-adr`, where it is numbered `0009`.
