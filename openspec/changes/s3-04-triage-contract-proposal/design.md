## Context

See `proposal.md` (Why) for the motivation. The current state that shapes the approach:

- **Triage (F18, ADR 0012).** `POST /api/v1/triage` sends the PDF natively to the model, which answers one JSON object validated by Zod (`classification`, `reason`, `cnpjs`, `customerName`, `notes`). The customer outcome is decided by code (`decideCustomer`) with a seller-portfolio scope. The agent has exactly four read-only tools, at most 6 turns, and 60 seconds. Nothing is stored except the record of an unreadable file.
- **Contracts (F21, ADR 0007).** `GET /api/v1/contracts` is manager-only (`managerGuard` applied with `router.use`). Contract dates are calendar days stored at UTC midnight and read with `storedDay`; "today" is the Recife day from an injected clock. The notice deadline is `subDays(endDate, noticeDays)`, written once in `contract-status.ts` and once more in `contracts.service.ts`.
- **Data model.** `Contract` already has `number` (unique), `customerId`, `startDate`, `endDate`, `noticeDays`, `autoRenew`, `paymentTerms` (text), `minVolumeCents` (int), `hasAmendment`, and `file` (nullable path). The six sample contracts are already in the seed.
- **Boundaries.** Modules must not import other modules (checked by `tests/architecture/boundaries.test.ts`), so the triage module cannot call the contract helpers where they live today. ADR 0007 names this limitation and leaves "promoting them to `src/shared`" to a separate decision.
- **PRD.** US-020 asks for number, customer, start, end, notice days, auto-renewal, payment terms, and minimum volume; end computed by code from a term in months; written-out dates shown as `dd/mm/aaaa`; the most recent amendment wins and is signalled; nothing saved without the manager's confirmation. RN-11: deadline = end − notice, with the amendment's term, and the same rule for automatic renewal. RN-19: the agent may "propor o cadastro de um contrato" and never saves; dates are computed by code, not by the AI.

### What the six sample contracts say (read on 2026-12-06)

| File                                                  | Number      | Contracting party (CNPJ)                              | Signed                  | Term as written                                                                                                                                                                       | Notice             | Payment as written         | Minimum                     | Renewal clause                                                                         |
| ----------------------------------------------------- | ----------- | ----------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| CF-2025-019_Ipojuca_assinado                          | CF-2025-019 | Construções Ipojuca S.A. (39.098.671/0001-72)         | 10 de dezembro de 2025  | "12 (doze) meses, contados da data de sua assinatura"                                                                                                                                 | 15 (quinze) dias   | boleto bancário em 28 dias | R$ 35.000,00                | depends on an amendment                                                                |
| Contrato Belo Jardim 2025                             | CF-2025-011 | Materiais Belo Jardim S.A. (61.636.375/0001-37)       | 28 de outubro de 2025   | "de 1º de novembro de 2025 a 31 de outubro de 2026"                                                                                                                                   | 30 (trinta) dias   | 30 e 60 dias               | R$ 70.000,00                | depends on an amendment                                                                |
| Contrato CF-2025-014 - Construtora Maracatu           | CF-2025-014 | Construtora Maracatu Ltda (85.320.070/0001-80)        | 24 de novembro de 2025  | "de 1º de dezembro de 2025 a 30 de novembro de 2026"                                                                                                                                  | 30 (trinta) dias   | 30, 60 e 90 dias           | R$ 40.000,00                | depends on an amendment                                                                |
| Contrato CF-2025-016 + 1º aditivo - Comercial Surubim | CF-2025-016 | Comercial Surubim Ltda (45.764.479/0001-70)           | 10 de novembro de 2025  | "de 16 de novembro de 2025 a 15 de novembro de 2026"; 1st amendment signed 3 de novembro de 2026: end "15 de maio de 2027", minimum R$ 55.000,00 "a partir da assinatura deste termo" | 30 (trinta) dias   | 30 e 60 dias               | R$ 45.000,00 → R$ 55.000,00 | depends on an amendment                                                                |
| Contrato de Fornecimento - Construções Sobral         | CF-2026-002 | Construções Sobral S.A. (83.571.250/0001-09)          | 12 de janeiro de 2026   | "de quinze de janeiro de dois mil e vinte e seis a quatorze de janeiro de dois mil e vinte e sete"                                                                                    | 30 (trinta) dias   | 30 e 60 dias               | R$ 60.000,00                | depends on an amendment                                                                |
| Contrato Palmares Ltda (digitalizado), image only     | CF-2026-005 | Serviços Elétricos Palmares Ltda (10.533.783/0001-22) | 20 de fevereiro de 2026 | "de 1º de março de 2026 a 28 de fevereiro de 2027"                                                                                                                                    | 60 (sessenta) dias | 30, 60 e 90 dias           | R$ 50.000,00                | **"será renovado automaticamente por igual período, salvo manifestação em contrário"** |

Every contract also shows the DistriLux CNPJ 41.287.553/0001-06 as CONTRATADA. Payment is always "boleto bancário em ... dias, contados da emissão da nota fiscal". The values match `prisma/seed-contracts.ts`, including Palmares `autoRenew` true. The Palmares values were not verified by the task author; they were read here from the scanned image.

## Goals / Non-Goals

**Goals:**

- Keep the agent a reader: it copies text; code converts, calculates, and decides (`RN-19`).
- Isolate the term rule in one function so it can change in one place.
- One notice-deadline rule for the contract list, the registration response, and the proposal, with no module importing another.
- No migration and no change to stored data.

**Non-Goals:**

- A generic Portuguese natural-language date parser: only the forms in the spec are converted; anything else becomes a `not_converted` warning for the manager.
- Linking the saved contract to the triage run, or any server-side proposal state.
- Changing the top-level triage customer rule (the DistriLux CNPJ limitation of ADR 0012 stays as it is).

## Decisions

### D1. The reading is part of the validated final answer, not a new tool

The final answer gains a `contract` object (the `asWritten` fields), required when `classification` is `contract` and ignored otherwise. A missing or invalid reading is an invalid answer, which already consumes a turn and gets corrective feedback. The tools stay the four read tools.

- _Rejected: a `propose_contract` tool._ It would break the "only the four read tools" invariant of the spec and of ADR 0012, add a second path to validate, and buy nothing: the proposal is the end product of the run, not an action in the middle of it.
- _Rejected: a separate endpoint or a second model run for contracts._ A second upload and a second model call for the same document.

### D2. The model copies; code converts. One judgment stays with the model

Every value is copied as text. The only non-text value the model reports is `statesAutomaticRenewal`, a reading of the renewal clause comparable to the classification; the clause itself is shown next to it (`asWritten.renewal`), and the manager confirms it before saving.

- _Rejected: code detects automatic renewal by keywords._ Wording varies ("renovado automaticamente", "renovação automática", "prorrogado automaticamente") and negations ("não será renovado automaticamente") make keyword rules wrong in both directions.
- _Rejected: the model returns ISO dates and integers._ It contradicts `RN-19`, and the PRD measures dates (5 of 6 right before review), which code converts deterministically.

### D3. Pure conversion functions in `src/modules/triage/triage-contract-proposal.ts`

One file of pure functions with no I/O: written date → calendar day, Portuguese number words → integer (enough for days 1–31, months, notice periods, and years written as "dois mil e vinte e seis"), term text → months, notice text → days, Brazilian amount → cents, amendment resolution, warnings, and the assembly of the proposal from the reading, the customer decision, and the shared deadline rule. The customer decision stays in `triage-customer-decision.ts` and is passed in. Calendar days follow ADR 0007: built as local-midnight `Date` values from year, month, and day (never `new Date("YYYY-MM-DD")`, which is read as UTC) and formatted as `YYYY-MM-DD`.

### D4. Term in months ends the day before the anniversary — one function

`endDateFromTerm(anchor, months)` is the only place that knows the rule: the anniversary is the same day number `months` later or, when that day does not exist in the target month, the first day of the following month (following Código Civil art. 132 §3, "no imediato, se faltar exata correspondência"); the end date is the anniversary minus one day. So 2025-12-10 + 12 months → 2026-12-09, and 2026-01-31 + 1 month → anniversary 2026-03-01 → 2026-02-28. The anchor is the start date or, when there is none, the signing date (Ipojuca: "contados da data de sua assinatura"), with a warning.

- _Rejected: `addMonths(anchor, n) − 1 day` from `date-fns`._ `addMonths` clamps to the last day of the month, which gives 2026-02-27 for 2026-01-31 + 1 month, a day too early.
- _Rejected: the end date equal to the anniversary._ The samples and the seed (Ipojuca 2025-12-10 → 2026-12-09) end the day before.

### D5. Amendments: per field, the most recent amendment that states it

For the end date and for the minimum volume separately, the value comes from the most recent amendment that states that field, otherwise from the original. "Most recent" is the latest converted signing date; when two or more amendments exist and any signing date is missing, unconverted, or tied, document order decides and `amendment_order_uncertain` is raised. A stated but unconvertible amendment value never falls back to an older one: the field becomes `null` with `not_converted`. `hasAmendment` is true whenever at least one amendment is read.

- _Rejected: take every value from the single most recent amendment, `null` where it is silent._ Amendments ratify the earlier clauses ("Ficam ratificadas as demais cláusulas"), so a later amendment that changes only the volume does not undo an earlier extension.

### D6. Promote the contract-day helpers and the deadline rule to `src/shared`

Move `recifeDay`, `storedDay`, and `wholeDaysBetween` from `src/modules/contracts/contract-dates.ts` to `src/shared/contracts/contract-days.ts`, and add there `noticeDeadline(endDate, noticeDays)`, `formatDay` (`YYYY-MM-DD`), and `toStoredDay` (UTC midnight for writing). `contract-status.ts` and `contracts.service.ts` use `noticeDeadline` instead of their own `subDays`; the triage proposal uses the same function. `getContractStatus` stays in the contracts module because only it needs the status. Precedent: `src/shared/credit/available-credit.ts`, a business rule shared by modules.

- _Rejected: the triage imports the contracts module._ Breaks the module boundary and the architecture test.
- _Rejected: copy the subtraction into the triage._ Two copies of `RN-11` already exist; a third is how the rules drift apart.
- _Rejected: no deadline in the proposal._ US-020 shows the deadline before saving, and `RN-19` wants code to compute it.

This is the "separate decision" ADR 0007 leaves open and it crosses two modules, so an ADR is written at closure (see the ADR evaluation below).

### D7. The proposal's customer comes from the contracting party only

`asWritten.customerCnpj` and `asWritten.customerName` are those of the CONTRATANTE, and `proposed.customer` is decided by the existing `decideCustomer` with the same portfolio-scoped lookup, using only that CNPJ. The top-level `customer` of the triage is unchanged: when a contract shows another valid CNPJ besides the contracting party's, it is `needs_choice` (ADR 0012 limitation), while `proposed.customer` can be `confirmed`. The web screen shows `proposed.customer` for contracts. Correction found in cycle 3: the DistriLux CNPJ printed on the six samples (41.287.553/0001-06) fails the check digits, so the existing rules already drop it and the top-level customer of the samples is not made ambiguous by it; a valid company CNPJ would.

- _Rejected: change the top-level rule to ignore the DistriLux CNPJ._ A behavior change of F18 outside this task; ADR 0012 records it as a follow-up.

### D8. `POST /api/v1/contracts` in the contracts module

The router keeps `router.use(managerGuard)`, so the new route has the same guard as the list and the guard runs before body validation. The body is a Zod `strictObject` (trimmed `number` and `paymentTerms`, `z.iso.date()` dates checked as real calendar days, `endDate >= startDate`). The service checks the customer, writes the dates with `toStoredDay`, and builds the `201` body with the same mapping as a list entry (extracted from `list()` so both share it) and the injected clock. The repository gains a create method; a unique-constraint violation on `number` maps to `409`, which also covers two concurrent requests (a pre-check alone would not). The response is validated with the list-item schema before it is sent. `file` stays `null`.

### D9. Status codes: `404` for an unknown customer, `409` for a duplicate number

`404` "Customer not found." follows the orders API (`POST /api/v1/orders` documents `404` "Customer not found" for the `customerId` of its body). `409` "A contract with this number already exists." follows the conflict use in orders.

- _Rejected: `422` for an unknown customer._ Valid per RFC 9110, but inconsistent with the existing API.
- _Rejected: `400` for a duplicate number._ The body is valid; the conflict is with stored state.

### D10. The Save is an ordinary registration; no proposal state on the server

The web screen sends the values the manager confirmed or corrected. The request carries no triage id, token, or document, and the server does not remember proposals. This is what makes `RN-10` hold by construction: the only write is a manager's request.

- _Rejected: store the proposal and confirm it by id._ Stores document-derived data before any confirmation, against `RN-10` and the ADR 0012 rule that a triage stores nothing.

### D11. No migration

Every field already exists. The amendment history and the PDF are not stored (open questions Q1 and Q3).

### D12. Who receives the proposal

The triage remains open to `SELLER` and `MANAGER`, and both receive `contractProposal`: it is a reading of the document the user uploaded, with the customer limited to the user's portfolio, and nothing in it comes from stored contracts. Only a manager can save it (open question Q6).

### D13. Warning codes

Lowercase snake case like the other triage enums (`classification`, `outcome`): `missing`, `not_converted`, `end_date_from_term`, `start_date_from_signing`, `amendment_applied`, `amendment_order_uncertain`, `end_before_start`, each with the field it concerns or `null`. A field name, not a free text, so the screen can highlight the input, and nothing from the document is repeated in a warning.

### D14. Automatic renewal default (assumption, flag in the PR)

`autoRenew` is proposed `true` only when `statesAutomaticRenewal` is true. The brief assumed no sample states automatic renewal; Palmares CF-2026-005 does, so the assumption is recorded as "false unless the text states automatic renewal", and the Palmares answer key is `true`, consistent with the seed and with `contract-list`.

### ADR evaluation

- **ADR needed (next free number, expected 0016):** contract calendar days and the deadline rule move to `src/shared` and are shared by two modules (D6), and a term in months ends the day before the anniversary with the Código Civil art. 132 §3 fallback (D4). It references ADR 0007 and resolves its "the module owns the helpers" consequence. Written in the Consolidation phase from `docs/templates/adr.md`.
- **No new ADR for the triage:** the agent gains no write capability and no tool, and no new data goes to the provider, which are the triggers ADR 0012 names.

## Risks / Trade-offs

- [The model copies too much or too little text, for example the whole term clause into `start`] → the text then holds two dates or none and is not converted; the field is `null` with a warning and the manager types it.
- [A manipulated or mistaken `statesAutomaticRenewal`] → shown with the clause text, nothing is stored, and the manager confirms on Save.
- [Number-word coverage is limited to what contracts use] → anything else is `not_converted`, never guessed.
- [The scanned Palmares PDF depends on the model's vision] → same path as text PDFs (ADR 0012); the answer key covers it.
- [All six samples are already in the seed] → saving one of them in a seeded database answers `409`; demos and tests use a database without that number.
- [A larger final answer may fail validation more often and use more of the 6 turns] → the reading is flat, bounded (500 characters per text, 10 amendments), and the prompt lists the exact fields.
- [The Surubim minimum of R$ 55.000,00 applies "a partir da assinatura deste termo" (2026-11-03)] → only the current value is stored; the effective date is lost (Q4).
- [Moving the helpers touches tested contract code] → done as its own cycle with the existing contract tests unchanged and green before and after.

## Migration Plan

No database migration. The triage response gains one field (additive) and a new route is added; deploy as usual. Rollback is a revert of the code; no data needs to be undone, because a registered contract is an ordinary row of an existing table.

## Open Questions

Each has a proposed default that the specs already follow; the owner confirms or changes it in task 1.3, and any change goes back into the specs first.

- **Q1. Does the saved contract keep the original file?** Default: no; `file` stays `null`. ADR 0012 keeps the PDF in memory only, and storing it needs file storage and its own decision.
- **Q2. Are payment terms stored as text?** Default: yes, the text the manager confirms (the proposal offers the clause as written, for example "boleto bancário em 28 dias, contados da emissão da nota fiscal"; the seed uses short forms like "Boleto em 28 dias"). No normalization into installments.
- **Q3. Is the amendment history stored (original end, amendment signing dates, earlier minimums)?** Default: no; only the effective values and `hasAmendment`. Storing it needs an additive migration and a new requirement.
- **Q4. When does an amended minimum volume take effect?** Default: the stored minimum is the most recent amendment's value, with no effective date (Surubim: R$ 55.000,00 from 2026-11-03).
- **Q5. Is the contract number compared exactly?** Default: exact after trimming surrounding spaces, so "cf-2025-019" is a different number from "CF-2025-019". Alternative: upper-case normalization.
- **Q6. Does a seller receive `contractProposal`?** Default: yes (D12); only a manager can save. Alternative: `null` for sellers.
- **Q7. Should the proposal warn that the number is already registered?** Default: no; the Save answers `409`. A warning would need a lookup by number from the triage.
- **Q8. Notice periods in months and amounts only in words?** Default: not converted, with a warning. None of the samples needs them.
- **Q9. Can a contract be registered for an inactive or blocked customer?** Default: yes; the registration does not look at the customer status.
- **Q10. Should a stated start date or the signing date anchor a term counted "da assinatura" when both exist?** Default: the stated start date; the signing date is used only when no start is stated.

## Review fixes (2026-12-08)

- The minimum volume is the amount right after "R$", or the only amount in digits; a scale word ("mil", "milhão"), another number format, two different amounts, or more than 2.147.483.647 cents (the `Int` column of `contracts.min_volume_cents`) give `not_converted` instead of a wrong value. Before, the first number of the text was taken, so "Cláusula 5ª - R$ 35.000,00" proposed R$ 5,00.
- A term above 1200 months or a notice above 3650 days gives `not_converted`, so an absurd value in the document no longer raises a `RangeError` that turned the whole triage into a `502`.
- `autoRenew` also requires the renewal clause text, as the requirement says for a contract without a renewal clause.
- The time zone scenario runs the six sample proposals in child processes under `UTC`, `America/Recife` and `Asia/Tokyo`, so CI checks it instead of a manual run.
