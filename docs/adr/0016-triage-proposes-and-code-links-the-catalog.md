---
title: ADR-0016
status: proposed
date: 2026-12-07
owners: []
tags:
  - triage
  - ai-agent
  - orders
  - privacy
supersedes: null
superseded_by: null
---

# 0016: Triage proposes order drafts and code links lines to the catalog

## Context

ADR-0012 fixed the triage architecture: the agent reads one PDF, only code decides the customer, and nothing read from a document is stored or acted on without a person confirming it (`RN-10`, `RN-19`). The change `s3-02-triage-order-draft` extends the result with an order proposal: the lines of a purchase order, linked to catalog products, with review statuses, grouped repeated products, and alerts.

Two questions came up that cut across modules and across the privacy posture, and that the sibling change `S3-04-triage-contract-proposal` answers in the same way:

- Who creates the draft order from the proposal? The draft rules (active customer, active products, ERP price, one product per draft, credit and send rules) already live in the orders module, and modules cannot import each other.
- Who links a written line such as "CABO FLEXIVEL de 2,5" to a product? The model could do it through the products tool, but ADR-0013 (proposed, branch `S2-03-model-adr`) observed that the cheaper model called no product tool in 18 runs, and a link chosen by the model is exactly the kind of value `RN-19` keeps away from it.

## Decision

1. **The triage only proposes; the module that owns the data saves it, through its own routes.** `POST /api/v1/triage` returns `orderProposal` and saves nothing and calls no ERP. The web creates the draft with the existing `POST /api/v1/orders` and `PUT /api/v1/orders/{id}/items`, so every rule of the orders module applies unchanged. No confirmation route is added to the triage router. Future triage proposals, such as the contract proposal of S3-04, follow the same boundary.
2. **The model copies, code links.** The final answer holds the lines as text exactly as written (at most 100 lines, 500 characters each). Code links each line to the catalog, first by the written product code, then by every word of the description (accents and case ignored; text in parentheses of the written description is dropped; each word must begin a product word, with or without a final plural "es" or "s"), converts quantities and printed prices only when they are written in an unambiguous form, and decides every status and alert.
3. **The catalog is read whole by code and is never sent to the model.** A triage read returns every product, active or inactive, ordered by ERP code and capped at 1000. The catalog, the customer checks, and the alerts are computed after the model's answer; the set of tools offered to the model stays the four read tools of ADR-0012.

## Consequences

### Positive

- The seller reviews a proposal and the existing order rules stay the single place that creates drafts, so the triage cannot bypass them.
- No new data goes to the external provider: the catalog and the alerts never leave the system.
- Every link, quantity, price, total, and alert is pure code and unit-tested, and does not depend on the model calling a tool.
- A line that cannot be linked safely becomes a line for review, never a silent wrong link.

### Negative

- Confirming takes two requests (create the draft, then save the items). A failed second request leaves an empty draft; repeating with the same draft id is a replay in the orders module, so the web can retry without duplicating.
- The word rule is strict: free text such as "fio" written for "cabo" is not linked, and the seller adds the item by hand.
- The whole catalog is read for every order triage. It is bounded at 1000 products, which is enough for the challenge catalog (60 products) and would need a new decision for a much larger one.
- The grouping rule of the web (one product once, sum confirmed by the seller when a choice is made) is repeated outside the backend.

## Alternatives considered

### A confirmation route in the triage router

`POST /api/v1/triage/order-draft`, with the draft creation injected from `src/app`. It would be one request instead of two, but it adds a route, an OpenAPI path, and tests, and needs its own atomicity across two existing operations. It was not selected.

### The model suggests the catalog code through the products tool

It may match free text better, but the model would then choose the product, and the cheaper model does not call that tool reliably (ADR-0013, proposed). It was not selected.

### One `contains` query per line

It cannot ignore accents without a database extension, cannot express "every word starts a product word", costs one query per line, and the orders search hides inactive products, which the inactive alert needs. It was not selected.

## References

- OpenSpec change `openspec/changes/s3-02-triage-order-draft/` (design D1, D2, D3) and `docs/changes/s3-02-triage-order-draft.md`
- ADR-0012: Document triage agent architecture
- ADR-0013 (proposed, branch `S2-03-model-adr`, "document triage production model")
- Sibling change `S3-04-triage-contract-proposal`, which follows the same pattern. If it also creates an ADR, whichever merges second renumbers.
