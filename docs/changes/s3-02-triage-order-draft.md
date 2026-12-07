---
change_id: s3-02-triage-order-draft
date: 2026-12-07
status: in-progress
owners: [João]
tags: [triage, orders, ai-agent]
related_adrs: [ADR-0012, ADR-0016]
openspec_change: openspec/changes/s3-02-triage-order-draft/
---

# Draft order proposal from the document triage

## Objective

When the triage classifies a PDF as a purchase order, also read its lines and
propose a draft: each line linked to the catalog by code, with review statuses,
repeated products grouped, and alerts for the seller to review (F19, `RN-10`,
`RN-19`). Nothing is saved or sent by the triage.

## Change made

`POST /api/v1/triage` gains `orderProposal` in its `200` body: an object for an
`order`, `null` for any other classification.

- The model's final answer gains `order.lines` (required for an `order`, ignored
  without validation for any other classification). Each line holds `code`,
  `description`, `quantity`, `unit`, `unitPrice`, and `excerpt`, copied as text.
  At most 100 lines and 500 characters per text; a bad `order` answer is sent
  back with corrective feedback that names the field and repeats no content.
  `MAX_OUTPUT_TOKENS` rises from 4096 to 8192.
- `src/modules/triage/triage-order-draft.ts` holds the pure rules:
  `readQuantity`, `readPrintedPriceCents`, `unitsMatch`, `descriptionWords`, and
  `buildOrderProposal(reading, catalog, customers, today)`.
- Two new triage reads in `triage.repository.ts`: `listCatalog` (every product,
  by ERP code, capped at 1000) and `readCustomerChecks` (status, limit, and
  unpaid receivables of the decided customers, in the portfolio scope).
- `triage.agent.ts` builds the proposal after the customer decision, under the
  same deadline, with an injected clock (`now`), and adds a last `conclusion` step
  with the counts of lines read, linked, and left for review.
- `triageResultSchema` and `triage.openapi.ts` describe the field, and
  `openapi.json` is regenerated. The prompt asks for the lines as written.

The catalog and the customer data are never sent to the model, and the four read
tools are unchanged.

## Resulting behavior

- An order gets `orderProposal.lines` in written order, each with `asWritten`,
  one `status`, its quantity and printed price converted by code, `priceDiffers`,
  and its candidates ordered by product code.
- A line links by the written code (case and spaces ignored), otherwise by
  description words (accents, case, and connecting words ignored; each word must
  start a product word). More than 10 candidates is `not_found` with none listed.
- Status precedence: `not_found`, `needs_choice`, `inactive_product`,
  `unit_mismatch` (unit groups UN, M, RL, CX), `invalid_quantity`, `linked`.
  A quantity is converted only when it is a whole positive number in digits
  ("1.000" is 1000, "2,5" is not).
- A printed price is converted to cents when written in a clear form ("109" is
  10900). When it differs from the ERP price on a `linked` line, an alert is
  raised and the item uses the ERP price (`RN-05`).
- Repeated products are grouped once (`RN-06`) with `needsSumConfirmation`, and a
  sum or subtotal above the largest storable integer turns its lines
  `invalid_quantity`.
- Customer checks cover the confirmed customer or each option, with alerts
  `customer_not_active`, `over_credit_limit` (also for a negative credit), and
  `overdue_receivables` (due before today in America/Recife), then the line
  alerts `inactive_product` and `price_differs`, in that order.
- A discount or instruction written in the document stays a note and changes no
  link, price, or alert.
- A failure of the new reads answers `502` with the usual safe detail.

## Impact

- API: additive. `POST /api/v1/triage` gains `orderProposal`; no new route.
  `openapi.json` is regenerated and checked.
- Data: none. No migration; products, customers, and receivables are only read,
  and no order is created.
- Security and privacy: access is unchanged (`SELLER`, `MANAGER`). Alerts are
  computed only for customers the requester can see. No new data goes to the
  provider, and no log carries lines, prices, quantities, or alerts.
- Cost: a larger output limit (8192 tokens), charged only for tokens produced.
- Coordination: `S3-04-triage-contract-proposal` touches the same files and the
  same `document-triage` requirement. Whichever merges second rebases and keeps
  both `contractProposal` and `orderProposal`. If it also adds an ADR, the number
  of ADR-0016 may change.
- ADR decision: ADR-0016 (proposed) records that the triage only proposes while
  the owning module saves, and that code links lines to the catalog, which is
  read whole and never sent to the model. Triggers: a durable module boundary
  (D1) and a privacy invariant (D3), reused by S3-04.

## Validations executed

On 2026-12-07, base `origin/develop` `d394102`, HEAD `c10676c`:

- `pnpm format:check`: all matched files use Prettier code style.
- `pnpm verify`: typecheck, lint, unit tests (60 files, 881 tests passed),
  architecture test, `spec:validate` (28 passed, 0 failed, including
  `change/s3-02-triage-order-draft`), `openapi:check`, and `skills:check`.
- `pnpm test:coverage`: 60 files, 881 tests passed; statements 97.79%, branches
  95.5%, functions 98.43%, lines 97.71%.
- `pnpm test:integration`: 34 files, 617 tests passed.
- `pnpm build`: passed.
- `pnpm exec openspec validate s3-02-triage-order-draft --strict --no-interactive`:
  `Change 's3-02-triage-order-draft' is valid`.
- `pnpm test:container` is not applicable: no Dockerfile, migration, or health
  change.

## Related artifacts

- Proposal: `openspec/changes/s3-02-triage-order-draft/proposal.md`
- Design: `openspec/changes/s3-02-triage-order-draft/design.md`
- Specs: `specs/order-draft-proposal/spec.md` and `specs/document-triage/spec.md`
  in the same change
- Tasks: `openspec/changes/s3-02-triage-order-draft/tasks.md`
- ADRs: `docs/adr/0012-document-triage-agent-architecture.md` and
  `docs/adr/0016-triage-proposes-and-code-links-the-catalog.md`

## Usage

Upload an order PDF to `POST /api/v1/triage` with a seller or manager session.
To confirm, the web creates the draft with `POST /api/v1/orders` and sends the
reviewed items with `PUT /api/v1/orders/{id}/items`.

## Implementation notes

- The word rule is strict on purpose: a line that cannot be linked safely is
  left for review.
- The catalog read is capped at 1000 products.
- A `needs_choice` quantity is kept so the web can use it once a candidate is
  chosen; the web repeats the grouping rule at that moment.
