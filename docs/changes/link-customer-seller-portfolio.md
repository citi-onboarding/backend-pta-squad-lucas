---
change_id: link-customer-seller-portfolio
date: 2026-12-02
status: in-progress
owners: [João]
tags: [customers, portfolio, sellers, erp-sync, user-administration, rn-08]
related_adrs: [ADR-0008]
openspec_change: openspec/changes/archive/2026-12-02-link-customer-seller-portfolio/
---

# Link synchronized customers to seller accounts

## Objective

Seller-scoped customer views (RN-08) need a reliable link from each customer to
the assigned seller account. The change fills and maintains `customers.seller_id`
from the exact ERP seller name at seller registration and on every ERP sync.

## Change made

- Added `src/shared/database/customer-portfolio.ts` with helpers that take
  an open database transaction:
  - `lockCustomerPortfolio` takes the transaction-scoped PostgreSQL advisory lock
    (`pg_advisory_xact_lock`, one fixed key), released on commit or rollback.
  - `reconcileCustomerPortfolio` runs one set-based `UPDATE`. It links each
    customer to the `SELLER` account whose ERP seller name is the same non-blank
    text, and clears the link when no such account exists. It writes only rows
    whose link would change. Called with a name, it considers only the customers
    carrying that exact name.
- `UserAdministrationRepository.registerUser` now runs in one transaction. For a
  `SELLER` it waits briefly for the lock, creates the account with its invitation and
  reconciles that seller's name. The unique-violation mapping to HTTP 409 is
  unchanged.
- `PrismaErpSyncRepository.applyChanges` takes the lock first, applies the
  upserts and then reconciles the whole customer set, in the existing write
  transaction with its existing timeout. The ERP is read and validated before
  the lock is requested.
- `createErpSyncService` now calls `applyChanges` even when the ERP change set is
  empty, so stored links are repaired on a run with zero ERP changes. The
  `recordsChanged` counter counts only created or updated ERP records.
- The reconciliation uses the existing `customers.seller_id` column, its index
  and the unique `users.erp_seller_name` field.

## Resulting behavior

- A customer is linked to a seller only when the stored names match exactly,
  including case, accents and surrounding spaces. The original ERP seller name
  is kept on the customer.
- A customer with a missing or blank seller name, with a name no `SELLER` account
  carries, or whose only matching account is not a `SELLER`, stays stored with an
  empty link.
- Registering a seller for a name that imported customers already carry links all
  of them before the request reports success. The response and its invitation are
  the same as before. An email conflict preserves the existing rows. If a link
  write fails, the transaction rolls back the account and invitation creation
  along with its customer updates.
- A sync with no ERP changes fills missing links and repairs stale ones. Repeating
  it changes nothing, including `updated_at` of the customers.
- When the ERP moves a customer to another seller, the link follows. If the new
  name has no account, the old link is cleared and the new name is stored for a
  later registration.
- If a sync fails while reading the ERP or while writing, the previous customer
  fields and links stay. The run keeps its existing safe failure detail.
- When a registration and a sync both complete after overlapping, every customer
  carrying that name links to the registered seller. If seller registration
  reaches its lock wait deadline, it returns a retryable `503` with no writes
  from that attempt.
- A run that only fills links reports zero ERP records changed.

## Impact

- The registration and synchronization endpoints preserve their existing success
  payloads and authentication. The registration contract also documents the
  retryable `503` for lock contention.
- Seller registration waits up to two seconds for the lock. ERP network requests
  finish before synchronization attempts to acquire it.
- Every sync adds one reconciliation statement, including runs with no ERP
  change. It skips links that are already correct.
- After deployment, the first successful manual or scheduled sync populates the
  links of customers imported earlier. Rolling back stops reconciliation and
  leaves the stored links. If seller-facing features depend on current links,
  roll back those consumers with the reconciler.
- Downstream seller views and order authorization are separate changes and must
  treat an empty link as no access.
- Customers whose ERP name has no portal account stay outside every seller
  portfolio until an administrator registers that seller.

## Validations executed

Validation used pnpm 12.5.1 on a worktree based on `origin/develop` (`5fbe2df`).
Integration tests used the fake ERP in `tests/support/fake-erp.ts` and an
ephemeral PostgreSQL database started by Testcontainers.

- Red, three new integration files:
  `./node_modules/.bin/vitest run --config vitest.integration.config.ts src/app/create-app-customer-portfolio.integration.test.ts src/app/create-app-customer-portfolio-concurrency.integration.test.ts src/modules/erp-sync/erp-sync-portfolio.integration.test.ts`
  → `Test Files  3 failed (3)`, `Tests  7 failed | 2 passed (9)`. The failures were
  assertions on missing or stale links, on rollback after a rejected link write
  and on the final portfolio after overlapping operations. The duplicate-email and
  failed-ERP-read regressions passed.
- Green, same command → `Test Files  3 passed (3)`, `Tests  9 passed (9)`.
- Lock sensitivity: replacing the advisory lock call with a no-op made both
  concurrency tests fail (the newly synchronized customer stayed unlinked). The
  lock was restored and the tests passed again. The test barrier pauses just
  before commit so the other transaction can run while the changes are still
  uncommitted.
- `pnpm run format:check` → `All matched files use Prettier code style!`
- `pnpm run verify` → 35 test files and 350 unit tests passed, 3 architecture
  tests passed and OpenSpec reported `Totals: 20 passed, 0 failed (20 items)`.
  Typecheck, lint, OpenAPI and skills checks exited 0.
- `pnpm run build` → `pnpm typecheck && tsc -p tsconfig.build.json` exited 0.
- `pnpm run test:coverage` → 350 tests passed with 95.76% statements, 95.08%
  branches, 93.61% functions (44/47) and 95.62% lines. The initial run reported
  89.36% function coverage because this gate excludes integration tests.
  `src/shared/database/customer-portfolio.test.ts` adds three unit tests for
  the lock request and the global and exact-name reconciliation parameters.
- `pnpm run test:integration` → 22 files and 207 tests passed.
- `pnpm exec openspec validate link-customer-seller-portfolio --strict` →
  `Change 'link-customer-seller-portfolio' is valid`.

Behavior evidence in the integration tests:

- A test-only trigger rejects any change to `seller_id` to exercise rollback.
  Registration returns 500 without committing the new account, invitation or link.
  A sync returns
  `FAILED` with fields and links as before.
- A sync with unchanged ERP data fills and repairs links. A repeated sync
  leaves every row identical, and a transfer moves or clears the link.
- The transfer test expects 2 changed records for 2 ERP changes, and
  the fill-only test expects 0.
- One concurrency test holds a sync before its commit while a registration
  starts, the other holds a registration before its commit while a sync starts.
  Both end with every customer of that name linked. They wait for the other
  operation to finish or to appear blocked on a lock in `pg_stat_activity`, with
  no fixed sleeps.

## Related artifacts

- [Archived proposal](../../openspec/changes/archive/2026-12-02-link-customer-seller-portfolio/proposal.md)
- [Bounded seller registration wait](bound-seller-registration-wait.md)
- [Archived design](../../openspec/changes/archive/2026-12-02-link-customer-seller-portfolio/design.md)
- [Customer portfolio specification](../../openspec/specs/customer-portfolio/spec.md)
  and [ERP sync specification](../../openspec/specs/erp-sync/spec.md)
- [Tasks and Red/Green evidence](../../openspec/changes/archive/2026-12-02-link-customer-seller-portfolio/tasks.md)
- The shared authorization rule and transaction boundary warrant an ADR. [ADR-0008](../adr/0008-customer-portfolio-authorization.md)
- [ERP synchronization strategy](../adr/0003-erp-sync-strategy.md) and
  [Invitation-based account activation](../adr/0005-invitation-based-account-activation.md)

## Usage

As an administrator, register a seller through `POST /api/v1/users` with the
exact ERP seller name listed by `GET /api/v1/users/erp-seller-names`. After
deployment, run the existing manual sync or wait for the next scheduled sync
to populate earlier imports. Inspect the result in `customers.seller_id`.

## Implementation notes

- Matching uses equality on the stored text. A name qualifies when it contains
  at least one non-whitespace character.
- The reconciliation sets `updated_at` only on rows whose link changes.
- The test-only trigger in `tests/support/seller-link-failure.ts` exists only in
  the throwaway test database.
- The OpenSpec change was archived on 2026-12-02 after both specifications were synchronized.
