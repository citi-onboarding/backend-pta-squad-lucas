---
change_id: s3-02-triage-order-draft
date: 2026-12-07
status: in-progress
owners: [João]
tags: [triage, orders, ai-agent]
related_adrs: [ADR-0012, ADR-0017]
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
  `readQuantity`, `readPrintedPriceCents`, `unitsMatch`, `descriptionWords`,
  `writtenDescriptionWords`, `wordMatches`, and
  `buildOrderProposal(reading, catalog, customers, today)`. The word rule drops
  the text in parentheses of the written description (`writtenDescriptionWords`)
  and lets a written word match a product word that begins with it, also
  without a final plural "es" or "s" (`wordMatches`).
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
  description words (accents, case, and connecting words ignored; text in
  parentheses of the written description dropped; each word must begin a product
  word, with or without a final plural "es" or "s": "disjuntores caixa moldada
  100A" links "Disjuntor caixa moldada 100A", and "Lâmpada LED bulbo 9W (cx)"
  links "Lâmpada LED bulbo 9W"). More than 10 candidates is `not_found` with none
  listed.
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
- A code links its product only when the written description agrees with it (a
  written word of 3 or more letters starts a product word); otherwise the line
  goes to `needs_choice` (PR review F-03).
- More than 50 proposed items raise `too_many_items` (RN-06), and a catalog
  above the 1000-product cap links nothing and raises `catalog_incomplete`; both
  proposal alerts come first (PR review F-02, F-04).
- Merged with S3-04: the triage result carries both `contractProposal` and
  `orderProposal`.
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
  of ADR-0017 may change.
- ADR decision: ADR-0017 (proposed) records that the triage only proposes while
  the owning module saves, and that code links lines to the catalog, which is
  read whole and never sent to the model. Triggers: a durable module boundary
  (D1) and a privacy invariant (D3), reused by S3-04.

## Validations executed

On 2026-12-07, base `origin/develop` `d394102`, HEAD `da0a134` plus the
uncommitted review fixes (documents, OpenAPI text, one integration assertion):

- `pnpm format:check`: all matched files use Prettier code style.
- `pnpm verify`: typecheck, lint, unit tests (62 files, 948 tests passed),
  architecture test (3 passed), `spec:validate` (28 passed, 0 failed, including
  `change/s3-02-triage-order-draft`), `openapi:check`, and `skills:check`.
- `pnpm test:coverage`: 62 files, 948 tests passed; statements 97.79%, branches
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
  `docs/adr/0017-triage-proposes-and-code-links-the-catalog.md`

## Usage

Upload an order PDF to `POST /api/v1/triage` with a seller or manager session.
To confirm, the web creates the draft with `POST /api/v1/orders` and sends the
reviewed items with `PUT /api/v1/orders/{id}/items`.

Two local tools in `scripts/` help to check the proposal. Neither runs in CI.

- `pnpm triage:sample-report <folder> [--out <file.md>]` signs in to a running
  API (`TRIAGE_REPORT_EMAIL`, `TRIAGE_REPORT_PASSWORD`, optional
  `TRIAGE_REPORT_BASE_URL`, never printed), sends each PDF of the folder one at a
  time to `POST /api/v1/triage`, and writes a Markdown table with a section per
  order. It calls the real provider only when a person runs it by hand against an
  API that has one.
- `pnpm triage:simulated-server <pdf-folder> <readings-folder>` starts the API
  with a simulated model that answers readings transcribed from the PDFs (one
  `<pdf name>.json` each, kept outside the repository). It uses no key: it loads
  no `.env`, removes `ANTHROPIC_*`, uses placeholders for the ERP, and keeps the
  ERP synchronization off. It needs `DATABASE_URL` in the shell.

## Implementation notes

- The word rule is strict on purpose: a line that cannot be linked safely is
  left for review.
- The catalog read is capped at 1000 products.
- A `needs_choice` quantity is kept so the web can use it once a candidate is
  chosen; the web repeats the grouping rule at that moment.
- Sample result: the 12 simulated sample orders (catalog of the sample
  spreadsheet) gave 65 of 67 lines linked and 2 legitimate lines left for review.
  The table is kept outside the repository and goes in the pull request.
