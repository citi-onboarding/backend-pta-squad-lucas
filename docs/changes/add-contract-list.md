---
change_id: add-contract-list
date: 2026-11-29
status: in-progress
owners: []
tags: [contracts, f21, us-021, rn-11, s1-06]
related_adrs: [ADR-0007]
openspec_change: openspec/changes/add-contract-list/
---

# List contracts with notice deadline and status

> **Backend of F21.** This change completes the backend of F21 (card S1-06) on
> top of `add-contract-status-calculation`. The web table, the legend and the
> menu entry are a separate web task.

## Objective

Let the commercial manager see, in one list, which supply contracts need a
renewal notice and by when (US-021, RN-11), and provide the six contracts of the
client as test data.

## Change made

- Added `GET /api/v1/contracts` in `src/modules/contracts/`: Zod schemas, a
  Prisma read-only repository, a use case with an injected clock, a router that
  validates its own response, and the OpenAPI registration. The module is wired
  in `src/app/create-app.ts`, which accepts an optional `now` clock.
- The use case computes the notice deadline (end date minus notice days) for
  every row with `subDays`, and uses `getContractStatus` for the status kind. It
  orders by deadline ascending, then by contract number. `getContractStatus` was
  not changed.
- Date handling follows ADR-0007. The helpers are in
  `src/modules/contracts/contract-dates.ts`.
- Added an idempotent seed of the six client contracts and their customers
  (`src/shared/database/seed-contracts.ts`, called from `prisma/seed.ts`).
  Customers are upserted by `erpId` with an empty update, so the ERP sync is
  never overwritten. Contracts are upserted by `number`. `file` holds the path
  `contracts/<number>.pdf`; no PDF is stored.
- Manager-only access: the route is mounted behind `requireRole("MANAGER")`
  through the required `managerGuard` option of `createContractsRouter`.
  OpenAPI documents `security` (`bearerAuth`, `cookieAuth`) and the 401 and 403
  Problem answers.
- Regenerated `openapi.json`. No Prisma schema change and no migration.

## Resulting behavior

- `MANAGER` receives `200` with an array of `{ id, number, customer: { code,
name }, endDate, noticeDays, noticeDeadline, autoRenew, hasAmendment, status:
{ kind }, daysUntilDeadline }`. Dates are `YYYY-MM-DD`. `daysUntilDeadline` is
  negative after the deadline.
- On the reference day 2026-11-22 the six client contracts are: Belo Jardim
  `EXPIRED`; Maracatu `NOTICE_OVERDUE`; Ipojuca `NOTIFY_BY` (2026-11-24);
  Sobral `NOTIFY_BY` (2026-12-15); Palmares and Surubim `ON_TRACK`.
- The status depends on the calendar day in `America/Recife` (late evening in
  Recife is still the same day).
- Without a session the answer is `401`. `SELLER`, `FINANCE` and `ADMIN`
  receive `403`.
- An empty database returns `[]`. A response that breaks its own schema answers
  a safe `500`.

## Impact

- API: a new, additive route and its schemas in `openapi.json`.
- Database: data only (seed). No migration.
- Security: contract terms are commercial data, so only `MANAGER` reads them.
  No contract or customer data is logged.
- Dependencies: none new (`date-fns` came with the calculation change).
- Web and mobile clients can now consume the list. The web table is pending.

## Validations executed

Run on branch `S1-06-contracts-list` rebased on `develop`, Node.js 22.22.1,
pnpm 12.5.1.

- Red of group 5: the integration access test failed with `expected 200 to be
401` and `expected 200 to be 403` (4 failed, 1 passed), and the OpenAPI test
  failed with `security` undefined.
- Green and Refactor of group 5: `vitest run src/modules/contracts` → 27 passed;
  access integration test → 5 passed.
- `pnpm format:check` → clean.
- `pnpm verify` → exit 0, `Tests 347 passed (347)` in 34 files,
  `openspec validate --all --strict` → 18 passed.
- `pnpm test:integration` → `Tests 196 passed (196)` in 19 files.
- `pnpm build` → exit 0.
- `openspec validate add-contract-list --strict` → valid.
- `pnpm test:coverage` → 347 tests passed, but the global thresholds fail:
  statements 89.89% and lines 89.58% against 90%. The cause is
  `src/shared/database/seed-contracts.ts`, covered only by an integration test
  while coverage counts unit tests of `src/shared`. See the implementation
  notes.
- `pnpm test:container`: Not applicable. No runtime delivery, migration or
  health-check behavior changed.

## Related artifacts

- Proposal: `openspec/changes/add-contract-list/proposal.md`
- Specification: `openspec/changes/add-contract-list/specs/contract-list/spec.md`
- Design: `openspec/changes/add-contract-list/design.md`
- Tasks: `openspec/changes/add-contract-list/tasks.md`
- ADR: `docs/adr/0007-contract-day-time-zone-convention.md`
- Previous change: `docs/changes/add-contract-status-calculation.md`

## Usage

```bash
curl -H "Authorization: Bearer <manager session token>" \
  http://localhost:3000/api/v1/contracts
```

Seed the six contracts with the repository seed (`prisma/seed.ts`); it is safe
to run twice.

## Implementation notes

- The coverage threshold failure above needs a decision: move the seed out of
  `src/shared`, add a unit test for it, or exclude it from coverage like
  `create-database.ts`.
- The 30-day notice window is fixed. Whether it varies per client is an open
  product question owned by Fernanda Cavalcanti.
- The seeded customers are a copy of the prototype data, created only when
  missing. The ERP sync replaces them.
- `add-contract-status-calculation` is archived separately from this change.
