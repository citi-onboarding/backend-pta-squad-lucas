## Why

F21 (US-021, RN-11) must let the commercial manager see, in one list, which supply contracts need a renewal notice and by when. The status calculation already exists (`add-contract-status-calculation`), but nothing stores the real contracts or exposes them. This change completes the backend of F21 on top of that calculation: test data with the six contracts of the client, and the list endpoint.

## What Changes

- Seed the six contracts of the client (idempotent), together with the customers they belong to.
- Add `GET /api/v1/contracts`, which lists every contract with its customer (name and code), contract number, end of term, notice period in days, `autoRenew`, `hasAmendment`, notice deadline, status kind and days until the deadline.
- The notice deadline (end date minus notice days, RN-11) is returned for every row, including expired ones. The list is ordered by notice deadline ascending, ties broken by contract number.
- The status and the days until the deadline are computed for the calendar day of the request in `America/Recife`, read from an injected clock.
- The API returns codes and dates only. Display text ("Avisar até dd/mm/aaaa") and the legend belong to the web client.
- Restrict the endpoint to the `MANAGER` role (last task group, blocked until this branch is rebased on F01, branch `S1-04-auth-roles`, which is not merged yet).

In scope:

- Seed, repository, use case, controller, response schema, OpenAPI contract and tests for the list.
- The authorization requirement and its scenarios (401 without a session, 403 for `SELLER`, `FINANCE` and `ADMIN`), implemented only after F01 is available.

Out of scope:

- Web table, legend and menu entry (separate web task).
- Contract registration through triage (F20), notice inbox (F22) and any PDF reading or storage; the `file` column only holds a path.
- Filters, search and pagination; the list returns every contract (six in the test database).
- Changing the status rules, the 30-day window or the signature of `getContractStatus`.
- Any Prisma schema change or migration.
- Archiving `add-contract-status-calculation`.

## Capabilities

### New Capabilities

- `contract-list`: lists the supply contracts with their notice deadline and status, ordered by urgency, restricted to managers; includes the seed that provides the six client contracts.

### Modified Capabilities

None. `contract-status` is still an active change, so this change depends on its calculation without altering its spec.

## Impact

- **Business**: gives the manager the table that US-021 asks for. The expected result on 2026-11-22 is: Belo Jardim `EXPIRED`; Maracatu `NOTICE_OVERDUE`; Ipojuca `NOTIFY_BY` (2026-11-24); Sobral `NOTIFY_BY` (2026-12-15); Palmares and Surubim `ON_TRACK`. This also verifies the answer key that `add-contract-status-calculation` left unverified.
- **API**: new `GET /api/v1/contracts` and its schemas in the generated `openapi.json`. Additive; no existing route changes. Errors use Problem Details.
- **Database / migrations**: none. The `Contract` and `Customer` models already exist. The seed writes data only.
- **Security**: contract terms are commercial data, so the endpoint is manager-only (final task group). Logs must not carry contract or customer data.
- **Observability**: none beyond the existing request logging.
- **Dependencies**: none; `date-fns` is already present.
- **Documentation**: change summary `docs/changes/add-contract-list.md`; ADR evaluation recorded there (the time-zone convention is the candidate).
- **Code**: new `src/modules/contracts/` files for the list, wiring in `src/app/create-app.ts`, `prisma/seed.ts`, and `openapi.json`.
