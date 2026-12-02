---
change_id: s2-08-overdue-customers
date: 2026-12-01
status: in-progress
owners: [Gabriel Stamford]
tags: [overdue-customers, f14, rn-13, s2-08]
related_adrs: [ADR-0001, ADR-0004, ADR-0007]
openspec_change: openspec/changes/s2-08-overdue-customers/
---

# List customers with overdue receivables

> **Backend of F14 (`S2-08`).** Adds the authenticated read-only endpoint `GET /api/v1/overdue-customers` consumed by the commercial dashboard tab in `web-pta-squad-lucas` (`s2-08-overdue-customers`).

## Objective

Enable Finance (`Sérgio`) and Commercial Management (`Fernanda`) to inspect all customers with unpaid past-due receivables ranked from longest delay (`maxDaysLate`) to shortest, filterable by seller portfolio (`sellerId`), with both aggregated overdue amounts in integer cents (`RN-13`) and embedded per-title details (`F14`).

## Change made

- Added `src/modules/overdue-customers/` following the repository's isolated module structure (`overdue-customers.schemas.ts`, `overdue-customers.service.ts`, `overdue-customers.repository.ts`, `overdue-customers.openapi.ts`, and `overdue-customers.router.ts`):
  - `PrismaOverdueCustomersRepository` queries unpaid receivables (`paidAt: null`) with customer and seller relations and resolves unlinked ERP seller names (`Customer.erpSellerName`) against `User.erpSellerName`.
  - `createOverdueCustomersService` evaluates calendar-day lateness against `America/Recife` (`ADR-0007`), excludes future-due or due-today titles (`daysLate <= 0`), sums `overdueCents` in integer cents (`RN-13`), embeds per-customer overdue `receivables` (`erpId`, `installment`, `dueDate`, `daysLate`, `amountCents`) sorted by `daysLate` descending then `erpId` ascending, collects distinct `sellers` for the portfolio filter, and sorts customers by `maxDaysLate` descending (`overdueCents` descending, then `customer.code` ascending on ties).
  - `createOverdueCustomersRouter` validates query parameters (`sellerId`) and outgoing responses with Zod (`overdueCustomersQuerySchema`, `overdueCustomersResponseSchema`).
- Mounted `/api/v1/overdue-customers` in `src/app/create-app.ts` behind `roleGuard.requireRole("MANAGER", "FINANCE")`.
- Registered OpenAPI schemas and regenerated `openapi.json` (`scripts/generate-openapi.ts`, `scripts/check-openapi.ts`). No Prisma schema change or database migration was needed (`Receivable`, `Customer`, and `User` from `ADR-0001` already hold all required fields).
- **ADR evaluation:** Not applicable for creating a new ADR. This change is a read-only aggregation module that reuses existing architectural decisions without altering system boundaries, dependencies, or security invariants: data storage and integer-cent representation follow `ADR-0001`, opaque session authentication and role guards follow `ADR-0004`, and `America/Recife` vs. UTC calendar-day comparison follows `ADR-0007`.

## Resulting behavior

- `MANAGER` and `FINANCE` callers receive `200 OK` from `GET /api/v1/overdue-customers` with `{ sellers, items }` ordered from highest `maxDaysLate` to lowest.
- Customers with zero unpaid past-due receivables (only paid titles, future-due titles, or titles due today in `America/Recife`) are omitted from `items`.
- Customers with multiple unpaid past-due receivables appear once with `overdueCents` equal to the integer-cent sum of their overdue titles, `maxDaysLate` equal to their oldest unpaid title's delay, and `receivables` listing each overdue title (`erpId`, `installment`, `dueDate` as `YYYY-MM-DD`, `daysLate`, `amountCents`).
- Passing `?sellerId=<id>` filters `items` to that seller's portfolio while preserving `sellers` metadata so the client selector retains all portfolios; a blank `sellerId` returns `400` Problem Details.
- Unauthenticated requests receive `401`; `SELLER` and `ADMIN` callers receive `403`.

## Impact

- **API/OpenAPI compatibility:** Additive endpoint `GET /api/v1/overdue-customers` and `OverdueCustomerItem` component schema in `openapi.json`; no breaking changes to existing endpoints.
- **Database migration and rollback:** No schema change or migration. Rollback is a clean revert of the application commit.
- **Security and privacy:** Restricted to `MANAGER` and `FINANCE` roles so sellers cannot inspect delinquency across other portfolios; no request bodies, tokens, or customer financial records are written to logs.
- **Observability and operations:** Standard HTTP request logging and Problem Details error handling apply; no new background jobs or environment variables.

## Validations executed

All commands ran on branch `S2-08-overdue-customers` (Node.js v24.22.1 / pnpm):

- **Red:** `vitest run src/modules/overdue-customers/` failed with `Error: Cannot find module './overdue-customers.service.js'` (`4 failed`).
- **Green:** `vitest run src/modules/overdue-customers/overdue-customers.service.test.ts src/modules/overdue-customers/overdue-customers.router.test.ts src/modules/overdue-customers/overdue-customers.openapi.test.ts src/app/create-app-overdue-customers.test.ts` → `Test Files 4 passed (4), Tests 13 passed (13)`; `vitest run --config vitest.integration.config.ts src/modules/overdue-customers/overdue-customers.integration.test.ts` → `Test Files 1 passed (1), Tests 1 passed (1)`.
- **Refactor & full suite:**
  - `prettier --check` on all touched/created files → `All matched files use Prettier code style!` (note: repo-wide `prettier --check .` warns on untouched CRLF checkouts on Windows when `core.autocrlf=true`).
  - `tsc --noEmit` & `tsc -p tsconfig.build.json` (`pnpm build`) → exit `0`.
  - `eslint .` → exit `0`, 0 errors/warnings.
  - `vitest run --coverage --exclude '**/*.integration.test.ts'` (`pnpm test:coverage`) → exit `0`, `Test Files 38 passed (38), Tests 360 passed (360)`; coverage `96.23%` statements, `95.04%` branches, `95.55%` functions, `96.11%` lines.
  - `vitest run tests/architecture` → exit `0`, `Test Files 1 passed (1), Tests 3 passed (3)`.
  - `vitest run --config vitest.integration.config.ts src/modules/overdue-customers/overdue-customers.integration.test.ts` → exit `0`, `Test Files 1 passed (1), Tests 1 passed (1)`.
  - `openspec validate --all --strict --no-interactive` → `Totals: 20 passed, 0 failed (20 items)`.
  - `node --import tsx scripts/check-openapi.ts` (`pnpm openapi:check`) → exit `0`.
  - `node scripts/check-agent-skills.mjs` (`pnpm skills:check`) → exit `0` (`7 skills citi-*`, `6 skills openspec-*`).
  - `pnpm test:container`: Not applicable — runtime container delivery, Dockerfile, and health checks were not modified.

## Related artifacts

- Proposal: `openspec/changes/s2-08-overdue-customers/proposal.md`
- Specification: `openspec/changes/s2-08-overdue-customers/specs/overdue-customers/spec.md`
- Design: `openspec/changes/s2-08-overdue-customers/design.md`
- Tasks: `openspec/changes/s2-08-overdue-customers/tasks.md`
- Related ADRs: `docs/adr/0001-sprint-1-data-model.md`, `docs/adr/0004-opaque-session-authentication.md`, `docs/adr/0007-contract-day-time-zone-convention.md` (no new ADR warranted)

## Usage

```bash
curl -H "Authorization: Bearer <manager-or-finance-session-token>" \
  "http://localhost:3000/api/v1/overdue-customers?sellerId=<optional-seller-id>"
```

## Implementation notes

- Because `s1-03-erp-sync` populates `Customer.erpSellerName` while `Customer.sellerId` may still be `null` before user linkage, `createOverdueCustomersService` resolves `Customer.seller` first, then matches `Customer.erpSellerName` against `User.erpSellerName`, and falls back to `{ id: erpSellerName, name: erpSellerName }` so portfolio filtering works seamlessly in both linked and unlinked states.
- The OpenSpec change remains active (`in-progress`) until explicit archive confirmation.
