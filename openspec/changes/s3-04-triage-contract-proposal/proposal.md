## Why

A sales manager who receives a supply contract in PDF still has to hunt for the number, the dates, the notice period, the payment terms, and the minimum volume in the whole document and type them in, and contracts have expired without anyone noticing (feature F20, task S3-04, US-020). The triage agent already classifies a PDF as `contract` (F18); it can now also read the contract and propose its registration, as long as code (not the AI) converts and calculates every value (`RN-19`), the agent never saves (`RN-10`), and the manager saves explicitly.

## What Changes

- When a triage classifies a document as `contract`, the result carries a **contract proposal**:
  - `asWritten`: what the agent read, copied exactly as written and never converted: contract number, customer name and CNPJ of the contracting party, signing date, start text, end text or term text (for example "quinze de janeiro de dois mil e vinte e seis" or "12 (doze) meses, contados da data de sua assinatura"), notice period, payment terms, minimum monthly volume, the renewal clause and whether it states automatic renewal, and every amendment (termo aditivo) found in the same file with its signing date, new end text, and new minimum volume.
  - `proposed`: the registration values computed by code from that text: number, customer (decided by the existing CNPJ rules), start date, end date, notice days, notice deadline (`RN-11`), automatic renewal, amendment flag, payment terms, and minimum volume in cents.
  - `warnings`: what the manager must look at (a value missing or not converted, an end date computed from a term, an amendment applied, an uncertain amendment order, an end before the start).
- Code converts dates written with digits or in Portuguese words (including "1º de novembro de 2025"), computes the end date of a term in months as the day before the anniversary (2025-12-10 + 12 months = 2026-12-09) in one isolated rule, applies the most recent amendment's end date and conditions, and computes the notice deadline as end date minus notice days with the same rule as the contract list.
- The agent gets no new tool: the reading is part of its validated final answer, it stays untrusted data, and the four read-only tools are unchanged (`RN-19`, ADR 0012).
- Add `POST /api/v1/contracts` (sales managers only, same guard as `GET /api/v1/contracts`): a strict Zod-validated body, `404` when the customer does not exist, `409` when the number is already registered, and `201` with the same shape as a contract list entry, status included. This is the manager's explicit **Save**: nothing read from a document is stored any other way.
- Promote the contract calendar-day helpers (ADR 0007) and the notice-deadline rule to `src/shared`, so the triage and contracts modules share them without importing each other and without duplication.
- **Assumption to confirm (also for the pull request description):** the proposed `autoRenew` is `true` only when the text states automatic renewal, and `false` otherwise. The task brief assumed that no sample contract states it; reading the six samples shows that five say renewal depends on an amendment (`autoRenew` false), but **Palmares CF-2026-005 states it** ("será renovado automaticamente por igual período, salvo manifestação em contrário ... com antecedência mínima de 60 (sessenta) dias"), which matches the existing seed (`autoRenew` true).

### In Scope

- The `contract-proposal` capability: the reading, the conversion and calculation rules, the amendment rule, the warnings, and the proposal in the triage result.
- The `contract-registration` capability: `POST /api/v1/contracts` with its authorization, validation, conflict rules, response, and OpenAPI contract.
- The change to the triage result of `document-triage`, which gains the `contractProposal` field.
- Pure conversion functions in `src/modules/triage/triage-contract-proposal.ts`; shared calendar-day helpers in `src/shared`.

### Out of Scope (Non-Goals)

- Saving anything from the triage itself, or linking a saved contract to a triage run: the manager's Save is an ordinary registration request with values the manager confirmed or corrected.
- Storing the PDF, its path, or the amendment history (original end date, amendment signing dates, earlier minimum volumes); see the open questions in `design.md`.
- Editing or deleting a contract, a contract detail endpoint, and notices (US-022).
- Converting amounts written only in words, notice periods in months, or terms in days; these become warnings for the manager.
- Normalizing payment terms; they stay free text.
- Formatting dates as `dd/mm/aaaa`: the API keeps `YYYY-MM-DD` (ADR 0007) and the web screen formats them.
- The web screen, and the production model choice.

## Capabilities

### New Capabilities

- `contract-proposal`: The registration proposal built from a contract PDF: values read exactly as written by the agent, converted and calculated by code (dates, term, amendments, notice deadline, amounts), with warnings, and never saved.
- `contract-registration`: The sales manager's explicit registration of a supply contract, validated, unique by number, and returned with its notice deadline and status.

### Modified Capabilities

- `document-triage`: the requirement "Triage result of a readable PDF" now allows one more field, `contractProposal` (null unless the classification is `contract`), which is the only part of the result that carries dates and amounts computed by code.

## Impact

- **Business:** A manager uploads a contract and gets, in under a minute, the registration already filled and the dates already converted, with warnings where a person must look. Nothing is registered until the manager saves, so a wrong reading costs nothing.
- **API:** `POST /api/v1/triage` gains `contractProposal` in its `200` body (additive; older clients ignore it). New `POST /api/v1/contracts` with `201`, `400`, `401`, `403`, `404`, and `409`. `openapi.json` is regenerated from the same Zod schemas and checked with `pnpm openapi:check`.
- **Database / Migrations:** None. The `contracts` table already has every column, `number` is already unique, and `payment_terms` is already text. Dates are stored at UTC midnight (ADR 0007).
- **Security:** Registration is manager-only (`401` without a session, `403` for `SELLER`, `FINANCE`, and `ADMIN`). The document stays untrusted: what it says can only appear as text in `asWritten` and cannot change the rules, the customer decision, or any stored data. The agent still cannot write.
- **Privacy:** No new data goes to the model provider; the PDF already does (ADR 0012, still pending owner assessment).
- **Observability:** No log carries the request body, contract values, CNPJs, names, or the model's reading; registration logs at most the status.
- **Documentation:** OpenSpec artifacts under `openspec/changes/s3-04-triage-contract-proposal/`, `docs/changes/s3-04-triage-contract-proposal.md`, and an ADR evaluated at closure for the shared contract-day helpers and the term rule (see `design.md`).
- **Dependencies:** None new (`date-fns` is already used).
