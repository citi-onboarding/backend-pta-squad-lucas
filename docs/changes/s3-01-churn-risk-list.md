---
change_id: s3-01-churn-risk-list
date: 2026-12-07
status: in-progress
owners: [Gabriel Stamford]
tags: [churn-risk, contacts, customers, portfolio, rnc]
related_adrs: [ADR-0001, ADR-0004, ADR-0007, ADR-0008, ADR-0014]
openspec_change: openspec/changes/s3-01-churn-risk-list/
---

# Churn risk list, outreach contact tracking, and customer card risk

## Objective

Expose weekly `HIGH` and `MEDIUM` churn-risk customers (`F27`, `US-027`, `US-028`) ordered by probability with seller/segment filtering, last purchase date, 12-month revenue (`RN-17`), and outreach contact tracking/undo, while populating the customer card's risk band, reason, and calculation date (`US-004`, `RN-20`).

## Change made

- Added the additive `ChurnContact` Prisma model (`churn_contacts`) and PostgreSQL migration `prisma/migrations/20261206210000_s3_01_churn_contacts/migration.sql` linking `customer_id`, `recorded_by_id`, and `contacted_at`, and regenerated the Prisma client.
- Implemented `src/modules/churn-risk/` (`churn-risk.repository.ts`, `churn-risk.service.ts`, `churn-risk.schemas.ts`, `churn-risk.openapi.ts`, `churn-risk.router.ts`) and mounted `/api/v1/churn-risk` in `src/app/create-app.ts` behind `requireRole("MANAGER", "FINANCE", "SELLER")`.
- Enriched `src/modules/customers/` (`customers.repository.ts`, `customers.service.ts`, `customers.schemas.ts`) so `GET /api/v1/customers/:id` returns `risk: { band, mainReason, calculatedAt } | null` from `churn_risks` (`US-004`, `RN-20`).
- Registered `churn-risk.openapi.ts` in `scripts/generate-openapi.ts` and `scripts/check-openapi.ts` and regenerated `openapi.json`.

## Resulting behavior

- `GET /api/v1/churn-risk` (optional `sellerId` and `segment` query params) returns only `HIGH` and `MEDIUM` at-risk customers ordered by `probability` descending, enriched with seller portfolio (`ADR-0008`), segment, `mainReason`, `calculatedAt`, `lastPurchaseDate`, deduplicated 12-month issued-receivable `revenue12mCents` (`RN-17`), and active outreach `contact` recorded since `calculatedAt`.
- `MANAGER` and `FINANCE` see all portfolios; `SELLER` is restricted strictly to `customer.seller_id === user.id` (`RN-08`); `ADMIN` receives `403` and unauthenticated callers receive `401` Problem Details.
- `POST /api/v1/churn-risk/:customerCode/contacted` records an outreach contact (idempotent within the active risk-calculation cycle) and returns `contactedAt` + `recordedBy`; `DELETE /api/v1/churn-risk/:customerCode/contacted` undoes the active cycle contact (`204`); out-of-scope or missing customers answer `404`.
- `GET /api/v1/customers/:id` returns calculated `risk` (`HIGH`, `MEDIUM`, or `LOW` with `mainReason` and `calculatedAt`) or `null` when uncalculated.

## Impact

- Additive API endpoints under `/api/v1/churn-risk` and additive enrichment of `CustomerCard.risk` in `openapi.json`.
- One additive migration (`20261206210000_s3_01_churn_contacts`) creating `churn_contacts` with no destructive modifications to existing tables; rollback is safe by reverting the application code.
- Preserves strict module isolation (`app → modules → shared`) and Zod validation at every HTTP boundary.

## Validations executed

- `tsc --noEmit` and `tsc -p tsconfig.build.json` — exited `0`.
- `eslint --ignore-pattern "data/.venv/**" .` — `0` errors.
- `vitest run src/app/create-app-churn-risk.test.ts src/modules/customers/customers.service.test.ts src/modules/customers/customers.openapi.test.ts tests/architecture/boundaries.test.ts` — `4 passed (4)`, `20 passed (20)`.
- `vitest run --config vitest.integration.config.ts src/app/create-app-churn-risk.integration.test.ts` — `1 passed (1)`, `4 passed (4)` against PostgreSQL 17 (`Testcontainers`).
- After merging `develop` (with S2-02 #36): `pnpm test:integration` — 34 files, 616 tests passed; `pnpm test:container` — image built, every migration applied including `20261206210000_s3_01_churn_contacts`, production container smoke test passed.
- `openspec validate --all --strict --no-interactive` — `28 passed, 0 failed`.
- `node --import tsx scripts/check-openapi.ts` and `node scripts/check-agent-skills.mjs` — exited `0`.

## Related artifacts

- Proposal: [proposal.md](../../openspec/changes/s3-01-churn-risk-list/proposal.md)
- Specification: [spec.md](../../openspec/changes/s3-01-churn-risk-list/specs/churn-risk/spec.md)
- Design: [design.md](../../openspec/changes/s3-01-churn-risk-list/design.md)
- Tasks: [tasks.md](../../openspec/changes/s3-01-churn-risk-list/tasks.md)
- Related ADRs: `ADR-0001`, `ADR-0004`, `ADR-0007`, `ADR-0008`, `ADR-0014` (no new ADR required)

## Usage

- List at-risk customers: `GET /api/v1/churn-risk?sellerId=&segment=`
- Record outreach contact: `POST /api/v1/churn-risk/:customerCode/contacted`
- Undo active outreach contact: `DELETE /api/v1/churn-risk/:customerCode/contacted`
- Read customer card with churn risk: `GET /api/v1/customers/:id`

## Implementation notes

- Contacts remain preserved across weekly model recalculations in `churn_contacts`; only contacts with `contactedAt >= churnRisk.calculatedAt` are active for the current cycle and eligible for `DELETE` undo.
