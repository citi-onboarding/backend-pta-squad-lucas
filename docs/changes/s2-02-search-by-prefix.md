---
change_id: s2-02-search-by-prefix
date: 2026-12-09
status: in-progress
owners: [Benjamim Bahia]
tags: [customers, search, s2-02, client-correction]
related_adrs: []
openspec_change: openspec/changes/s2-02-customer-search/
---

# Customer search by the start of the code and the CNPJ

## Objective

In a meeting, the client asked that the customer code and the CNPJ be matched by the start of what the user types, so a seller finds a customer by typing the first characters.

## Change made

- **`src/modules/customers/customers.repository.ts`.** The customer code is now matched with `startsWith` (case-insensitive) instead of `equals`, and the CNPJ with `startsWith` over the stored digits instead of `contains`. The name rule and the `escapeLike` escaping of `\`, `%` and `_` are unchanged.
- **`src/modules/customers/customers.service.ts`.** `SearchCriteria.cnpjDigits` became `cnpjPrefix`. It is set only when the text is made of digits and the CNPJ punctuation (`.`, `/`, `-`, and spaces) and has at least 2 digits. Any other text, such as `C009` or `Loja 24h`, is never turned into digits.
- **`src/modules/customers/customers.schemas.ts`.** `SEARCH_RULES.minCnpjDigits` was removed; `minQueryLength` (2) is the single minimum for the text and for the CNPJ digits. The `q` parameter now carries a description.
- **OpenAPI.** The summary and the `q` description of `GET /api/v1/customers` describe the new rules. `openapi.json` was regenerated with `pnpm openapi:generate`.
- The triage tools use their own CNPJ lookup (`src/modules/triage/cnpj.ts` and its repository), not this search, so they are unchanged.

## Resulting behavior

- `q=C00` and `q=c00` return every customer whose code starts with `C00`, `C009` included. A complete code still finds its customer. The middle or the end of a code no longer matches.
- A stored CNPJ `55794120000100` is returned for `55`, `557`, `55.7` and `55.79`, and is not returned for `794`. Punctuation in the typed text is ignored.
- A text with letters, such as `C009` or `Loja 24h`, is compared with names and codes only.
- A text can match through more than one rule; the result is the union, each customer once.
- Unchanged: the portfolio filter applied before the limit (a seller sees only their own portfolio, a manager and finance see all), the order by name and code, the limit of 20 for a search and 100 for an empty `q`, the minimum of 2 characters (a single character returns an empty list), the 100-character maximum, and the NUL check.

## Impact

- **API.** No new field or route. The result set of `GET /api/v1/customers?q=` changes: a CNPJ in the middle of the digits, and a code that only contains the text, are no longer found. A code prefix and a CNPJ of 2 or 3 digits now are. `openapi.json` changes only in the summary and the `q` description.
- **Database.** No migration. Prefix patterns on `cnpj` and `erp_id` do not need a new index at the current size (the 5,000-customer response-time test still passes).
- **Consumers.** The web search box gets the new results with no change.
- **Specification.** The code was written first, without an OpenSpec change of its own. The unarchived `openspec/changes/s2-02-customer-search/` was then reconciled with it: the "Search criteria" requirement and its scenarios in `specs/customer-search/spec.md`, D2, D3, A5 and L4 in `design.md`, the search bullet and known limits in `proposal.md`, and a new section 8 in `tasks.md`. The old rules (exact code, CNPJ from 4 digits, "contains") no longer appear there.

## Validations executed

Run on 2026-12-09 on Windows, after the specification was reconciled:

| Command                 | Result                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test:integration` | exit 0: 35 files, 666 tests passed (run before the specification edit; no code changed since)                                                                       |
| `pnpm verify`           | exit 0: typecheck, lint, unit tests, architecture tests, `openspec validate --all --strict` (including `s2-02-customer-search`), `openapi:check` and `skills:check` |
| `pnpm test:coverage`    | exit 0                                                                                                                                                              |
| `pnpm build`            | exit 0                                                                                                                                                              |
| `pnpm format:check`     | exit 1, from CRLF line endings (`core.autocrlf=true`); `prettier --check --end-of-line auto .` passes                                                               |

## Related artifacts

- Proposal, design and tasks: `openspec/changes/s2-02-customer-search/` (`proposal.md`, `design.md`, section 8 of `tasks.md`).
- Specification: `openspec/changes/s2-02-customer-search/specs/customer-search/spec.md`, requirement "Search criteria".
- Related change: [s2-02-customer-search](s2-02-customer-search.md).
- ADRs: Not applicable. The change reuses the existing design and adds no architectural decision.

## Usage

- `GET /api/v1/customers?q=C00` lists the customers whose code starts with `C00`.
- `GET /api/v1/customers?q=55.7` lists the customers whose CNPJ starts with `557`.

## Implementation notes

- The CNPJ rule needs at least 2 digits after the punctuation is dropped, so `5.` does not compare with CNPJs, although it still matches names and codes.
- A text made only of digits can match by name, by code and by CNPJ at once.
