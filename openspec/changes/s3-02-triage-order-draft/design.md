## Context

The triage agent (ADR-0012) sends the PDF to the model, runs up to 6 turns with four read-only tools, and returns a validated result in which code, never the model, decides the customer (`triage-customer-decision.ts`). The draft order rules belong to the orders module (S2-01): `POST /api/v1/orders` refuses a customer that is not `ACTIVE`, and `PUT /api/v1/orders/{id}/items` accepts each product once, only active products, and always prices with the ERP price. Modules cannot import each other (`AGENTS.md`). The triage read repository already lists products including inactive ones, and the orders search lists only active ones.

The catalog is small (60 products in the challenge data, units `UN`, `RL`, `M`, and `CX`). ADR-0013 (proposed) observed that Haiku called no product tool in 18 runs, so any price or product check that depends on the model calling a tool goes unseen.

The branch `S3-04-triage-contract-proposal`, not yet merged, adds `contractProposal` to the same result with the same pattern: the model copies values as written, code converts them, and the module that owns the data saves them on an explicit request.

## Goals / Non-Goals

**Goals:**

- Same pattern as S3-04: the reading is part of the validated final answer, a pure module builds the proposal, and the result schema and OpenAPI describe it.
- Every link, quantity, price, total, and alert is decided by pure, unit-tested code.
- The seller's confirmation reuses the S2-01 endpoints unchanged.

**Non-Goals:**

- A confirmation endpoint in the triage router (decision of João, 2026-12-07).
- Fuzzy or semantic search, synonyms of product names, or unit conversion.
- Sending the catalog to the model or adding a tool.

## Decisions

### D1. The triage only proposes; the web confirms through S2-01

The result gains `orderProposal`. The web creates the draft with `POST /api/v1/orders` and then sends the reviewed items with `PUT /api/v1/orders/{id}/items`, and opens the order builder. The existing rules (active customer, active products, ERP price, one product per draft, credit and send rules) apply unchanged, and the ERP is reached only by the normal send.

- Rejected: `POST /api/v1/triage/order-draft` with the draft creation injected from `src/app`. It would be one request instead of two, but it adds a route, an OpenAPI path, and tests, and it would need its own atomicity across two existing operations. A failed second request leaves an empty draft; repeating with the same draft id is a replay in S2-01, so the web can retry without duplicating.

### D2. The model copies; code links

The final-answer schema gains `order: { lines: [...] }`, required when the classification is `order` (an `order` answer without it gets corrective feedback, as S3-04 does for `contract`), and dropped for any other classification. Each field is untrusted text of at most 500 characters, with at most 100 lines. The prompt asks for the product code only when it is printed, the excerpt of the line, and no conversion, completion, or catalog lookup.

- Rejected: the model suggests a catalog code through the products tool. It may match free text better, but the model would then choose the product, which the card forbids, and ADR-0013 shows the cheaper model does not call that tool reliably.

### D3. The whole catalog is read once and matched in code

A new triage read, `listCatalog`, returns every product (id, code, description, unit, ERP price, active), ordered by code, with a fixed cap of 1000. `triage-order-draft.ts` normalizes text (Unicode NFKD, marks removed, lower case, so "²" becomes "2") and applies the code rule, then the word rule of the spec: the text in parentheses of the written description is dropped, and a written word matches a product word that begins with it, with or without a final plural "es" or "s" (the 12 simulated sample orders showed 7 of 67 lines left unlinked by plurals and parenthesized notes, owner decision of 2026-12-07).

- Rejected: one `contains` query per line (the orders `searchActiveProducts` or the triage `listProducts`). It cannot ignore accents without a database extension, cannot express "every word starts a product word", needs one query per line, and the orders search hides inactive products, which the inactive alert needs.

### D4. Customer data for the alerts

A new triage read, `readCustomerChecks(customerIds)`, returns for the decided customers (match or options, at most 10) the status, the credit limit, and every unpaid receivable (amount, status, due date), with the same portfolio filter as every triage read. Available credit comes from `getAvailableCreditCents` in `src/shared/credit`. "Overdue" uses the customer card rule (due date before today's calendar day in America/Recife, ADR-0007) through a small local helper in the triage module, as `customer-dates.ts` already does in the customers module, because modules cannot import each other. Today comes from an injected clock so tests pin it. The rows come back in the order of the requested ids (the order of the customer decision), each customer's unpaid receivables by due date ascending with no cap, and the limit of 10 customers comes from the decision itself, not from the read.

### D5. Where the proposal is built

In `triage.agent.ts`, after the customer decision and before the result is returned, a `proposeOrder` step (the counterpart of S3-04's `proposeContract`) reads the catalog and the customer checks under the same abort signal and calls the pure `buildOrderProposal(reading, catalog, customerChecks, today)`. The agent params gain an `orderReads` dependency and a clock, both provided by the service from `readsFor(scope)`. A failure of those reads is handled like any other read failure (`502`, nothing passed on).

### D6. Shape of `orderProposal`

```
orderProposal: {
  lines: [{
    asWritten: { code, description, quantity, unit, unitPrice, excerpt },
    status: "linked" | "needs_choice" | "not_found" | "inactive_product" | "unit_mismatch" | "invalid_quantity",
    quantity: int | null,
    printedUnitPriceCents: int | null,
    priceDiffers: boolean,
    candidates: [{ productId, erpId, description, unit, listPriceCents, active, unitMatches }]
  }],
  items: [{ productId, erpId, description, unit, quantity, listPriceCents, subtotalCents, lineIndexes: int[], needsSumConfirmation: boolean }],
  proposedTotalCents: int,
  customerChecks: [{ customerId, status, availableCreditCents, overdueCount, overdueTotalCents }],
  alerts: [{ code, customerId: string | null, lineIndex: int | null }]
}
```

Line indexes are zero-based positions in `lines`. Candidates carry `unitMatches` so the web can keep a chosen candidate with a different unit out of the draft without repeating the unit rule. The schemas live in `triage.schemas.ts` (strict, validated before the response is sent) and are described in `triage.openapi.ts`; `openapi.json` is regenerated.

### D7. Larger model output

`MAX_OUTPUT_TOKENS` rises from 4096 to 8192, because an order with many lines and excerpts can exceed 4096 tokens, and a cut answer is invalid JSON that costs a turn and then fails. The provider charges only the tokens produced.

### D8. Grouping and the sum confirmation

Grouping happens only over `linked` lines. The confirmation of a sum is a web action: the backend marks `needsSumConfirmation`, and the web does not send a grouped item until the seller confirms it. When the seller chooses a candidate on a `needs_choice` line, the web applies the same grouping (one product once, sum of lines, confirmation when more than one line); this is the only rule repeated in the web, and it is specified there.

### D9. Coordination with S3-04

Both changes modify "Triage result of a readable PDF" and touch `triage.agent.ts`, `triage.schemas.ts`, `triage.prompt.ts`, `triage.openapi.ts`, and the router and integration tests that compare the whole `200` body. Whichever change merges second rebases, lists both `contractProposal` and `orderProposal` in that requirement, and keeps both prompt tasks. The final-answer refinements are independent (`contract` required for a contract, `order` required for an order).

### D10. Sample report script (local tool, approved after acceptance)

`pnpm triage:sample-report <folder> [--out <file.md>]` is a local tool in `scripts/`, in the pattern of `scripts/erp-smoke.ts`: a thin entry script plus a testable library. It is not system behavior, so it has no requirement in the specs. It never runs in CI and calls the real provider only when a person runs it by hand against a running API.

- Settings come from the environment: `TRIAGE_REPORT_EMAIL` and `TRIAGE_REPORT_PASSWORD` (never printed, logged, or written to the report) and `TRIAGE_REPORT_BASE_URL` (default `http://localhost:3000`). It signs in through `POST /api/v1/auth/login`, then sends each `.pdf` of the folder, in alphabetical order and one at a time, to `POST /api/v1/triage`, measuring each duration. Other files are ignored.
- It writes a Markdown report (to `--out`, otherwise to the output) with: (a) a summary table with file, classification, customer outcome with the name, lines, linked, to choose, for review by reason, sums to confirm, alert codes, seconds, and an empty "Conferido" column for the owner to mark whether the items were linked correctly; (b) one section per order file, one row per line with the written description, quantity and unit, status, and the linked code or the candidates; (c) the failures per file (HTTP status and problem title), without stopping the other files.
- The Markdown assembly is a pure function, tested without a network. HTTP goes through an injected `fetch`, and the folder reading through an injected reader, so the tests use no server, no file system, and no provider.

### D11. Local server with a simulated model (local tool, approved by the owner)

`pnpm triage:simulated-server <pdf-folder> <readings-folder>` starts the real API with a simulated model, so the sample table and the demonstration can be produced without calling any provider. It is a local tool in `scripts/` (a thin entry plus a testable library, as in D10), so it has no requirement in the specs and never runs in CI.

- **No secret is used.** The entry never imports `dotenv`, never opens a `.env` file, imports the `env` singleton only after it has fixed the ERP placeholders and deleted `ANTHROPIC_*` from the process, never creates the provider SDK (the simulated `triageModel` is injected), and never reads `ANTHROPIC_*` or the ERP key. It builds the environment itself from the shell (`DATABASE_URL`, `SERVER_PORT`, `SERVER_HOST`, and the like) and fills the ERP settings with unused placeholders (`ERP_API_URL=https://erp.invalid`, a placeholder key). The ERP synchronization is off, so no ERP request is made.
- **Readings live outside the repository.** Each `<pdf name without extension>.json` in the readings folder holds the transcribed reading of that PDF, in the shape of the agent's final answer (`classification`, `reason`, `cnpjs`, `customerName`, `notes`, `order.lines`), validated with Zod.
- At start, it reads each PDF, computes the SHA-256 of its bytes, and pairs it with its reading. It refuses to start, naming the file, when a PDF has no reading or a reading is invalid. It also refuses to start, naming both files, when two PDFs have the same bytes (the same hash would pair them with one reading). The extension `.pdf` is read in any case, and the reading is named after the PDF without its extension, in the original spelling.
- `createApp` receives `triageModel` set to a simulated `AgentModelClient`. It finds the `DocumentBlock` of the first user message, hashes the decoded base64, and answers one `TextBlock` with the reading as JSON, calling no tool. For an unknown document it answers `classification: "other"` with the reason "No simulated reading for this document.". It honors the abort signal.
- Everything after the model (customer decision, catalog linking, alerts, grouping, schema validation, steps) is the real code over the real database, which is what the sample table and the demonstration need to show.

## Risks / Trade-offs

- [Word rule too strict for free text, such as "fio" written for "cabo", or a size written as "2.5"] → the line becomes `not_found` and the seller adds it in the builder. Plurals and notes in parentheses are already handled by the rule. The sample-report script (follow-up) measures accuracy on the 12 orders. Changing the rule is a spec change.
- [Word rule too loose for short descriptions] → several candidates give `needs_choice`, never a silent wrong link.
- [The model merges two lines, splits one, or puts the quantity in the description] → the excerpt lets the seller compare with the PDF. Nothing is created without the review.
- [The over-limit alert uses only linked items] → it can understate the total. The builder recomputes credit (S2-04) on every save and before sending.
- [Catalog above 1000 products] → products past the cap would not be linked. That is acceptable for the challenge catalog (60); the cap keeps the read bounded.
- [Proposal computed for options the seller may not choose] → at most 10 customers, one bounded read.
- [Conflicts with S3-04] → see D9.

## Migration Plan

No migration and no new endpoint. The new field is additive. Rollback is reverting the change; clients that ignore `orderProposal` keep working.

## Open Questions

- Whether D1 and D3 deserve an ADR is evaluated at closure (`citi-close-change`): D1 sets a pattern (triage proposes, owning module saves) that S3-04 also follows.
