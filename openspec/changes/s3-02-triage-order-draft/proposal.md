## Why

A seller who receives a purchase order in PDF still types every line into the order builder, matching each written description to a catalog product and checking prices and the customer's credit by hand (feature F19, task S3-02). The triage agent already classifies a PDF as `order` and finds the customer (F18). It can now also read the order lines, so that code links each line to the catalog, raises the alerts a seller must see, and proposes a draft that the seller reviews and opens in the order builder. The agent proposes and the person confirms (`RN-10`, `RN-19`); nothing goes to the ERP except through the normal send.

## What Changes

- When a triage classifies a document as `order`, the result carries an **order proposal** (`orderProposal`, `null` otherwise):
  - For each written line, `asWritten`: the product code, description, quantity, unit, unit price, and the excerpt of the PDF, copied by the agent exactly as written and never converted.
  - For each line, what code concluded: the catalog candidates, the line status (`linked`, `needs_choice`, `not_found`, `inactive_product`, `unit_mismatch`, `invalid_quantity`), the quantity converted by code, the printed unit price converted by code, and whether it differs from the ERP price.
  - The proposed draft items: each linked product once (`RN-06`), with the sum of its lines and a flag asking the seller to confirm that sum when the product was written on more than one line.
  - Alerts computed by code: customer not active, over the available credit (`getAvailableCreditCents`), overdue receivables, inactive product (`RN-04`), and printed price different from the ERP price (`RN-05`).
- Code, never the model, links lines to the catalog: first by the exact product code written in the line, then by every word of the written description, accents and case ignored. No candidate, more than one candidate, an inactive product, a different unit (meters for a cable sold by roll), or a quantity that is not a whole positive number leaves the line for review, with no quantity presumed.
- A discount or price request written in the document stays only in `notes` (unchanged rule) and never changes a price.
- The agent gets no new tool and saves nothing. The four read-only tools are unchanged. The catalog is read by code for the linking, not by the model.
- No new endpoint: the seller's confirmation uses the existing order endpoints of S2-01 (`POST /api/v1/orders` and `PUT /api/v1/orders/{id}/items`), which keep their rules (active customer, active products, ERP price, credit and send rules of S2-04 and S2-06).

### In Scope

- The `order-draft-proposal` capability: the reading, the catalog linking, the review statuses, the grouping of repeated products, the alerts, and the proposal in the triage result.
- The change to the triage result of `document-triage`, which gains the `orderProposal` field.
- Pure functions in `src/modules/triage/triage-order-draft.ts`; a read of the catalog and of the customers' receivables inside the triage module.

### Out of Scope (Non-Goals)

- Creating, saving, or sending an order from the triage itself. The draft is created only by the seller's confirmation through the existing S2-01 endpoints. A new confirmation route in the triage router is not added (decision of 2026-12-07: modules cannot import each other, and S2-01 already owns the draft rules).
- Converting quantities between units (meters to rolls) or presuming a quantity for a line under review.
- Applying a discount or a printed price. The ERP price always wins (`RN-05`).
- Letting the model choose a catalog product, and fuzzy or semantic matching beyond the code and word rules.
- The web review screen (separate change in the web repository) and the sample-report script (follow-up after acceptance).
- The DistriLux own-CNPJ filter noted in ADR-0013, and the production model choice.

## Capabilities

### New Capabilities

- `order-draft-proposal`: The draft proposal built from a purchase order PDF: lines copied as written by the agent, linked to the catalog and converted by code, with review statuses, grouping of repeated products, and alerts, never saved.

### Modified Capabilities

- `document-triage`: the requirement "Triage result of a readable PDF" allows one more field, `orderProposal` (null unless the classification is `order`), which is the only part of an order result with amounts, credit, and overdue information computed by code.

## Impact

- **Business:** A seller uploads an order and gets, in under a minute, the lines already linked to the catalog with the ERP price, the repeated products grouped, and the alerts that would block or change the order. Nothing is created until the seller confirms, and the order goes to the ERP only through the normal send.
- **API:** `POST /api/v1/triage` gains `orderProposal` in its `200` body (additive; older clients ignore it). No new endpoint. `openapi.json` is regenerated from the same Zod schemas and checked with `pnpm openapi:check`.
- **Database / Migrations:** None. Products, customers, and receivables are only read.
- **Security:** Unchanged access (`SELLER` and `MANAGER`). The customer alerts are computed only for customers the requester can already see (portfolio scope, `RN-08`). The document stays untrusted: a written instruction cannot change a link, a price, a quantity, or any stored data.
- **Privacy:** No new data goes to the model provider: the catalog and the alerts are computed after the model's answer and are never sent to it.
- **Observability:** No log carries the order lines, prices, quantities, CNPJs, or names. The existing triage log keeps only status, duration, turns, and tool names.
- **Coordination:** The branch `S3-04-triage-contract-proposal` changes the same files and the same `document-triage` requirement. Whichever change merges second rebases and keeps both fields (`contractProposal` and `orderProposal`).
- **Documentation:** OpenSpec artifacts under `openspec/changes/s3-02-triage-order-draft/`, `docs/changes/s3-02-triage-order-draft.md`, and an ADR evaluated at closure.
- **Dependencies:** None new.
