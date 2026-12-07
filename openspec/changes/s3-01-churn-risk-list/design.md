## Context

See `proposal.md` for motivation and `specs/churn-risk/spec.md` for behavioral requirements.

On `develop`:

- `churn_risks` (`S2-05`) stores weekly active-customer assessments keyed by `customerCode` (`customers.erpId`) with `band` (`HIGH`, `MEDIUM`, `LOW`), `probability`, `mainReason`, `snapshotMonth`, and `calculatedAt`.
- `customers` (`S2-02`) already exposes `GET /api/v1/customers/:id` with a reserved `risk: null` field in `CustomerCard` (`src/modules/customers/customers.schemas.ts`).
- `dashboard` (`S2-07`) established `RN-17` receivable unification (`2026-10-01` ERP cutoff, excluding `REVERSED` historical rows, global ERP precedence by `erpId === titleId`). Because modules must never import other modules (`AGENTS.md`), `src/modules/churn-risk/` implements its own customer-scoped 12-month revenue and last-purchase aggregation behind its repository interface.

## Goals / Non-Goals

**Goals:**

- Add an additive `ChurnContact` table (`churn_contacts`) without modifying `churn_risks` so weekly model upserts (`churn_model.py`) never overwrite recorded outreach calls.
- Serve `GET /api/v1/churn-risk`, `POST /api/v1/churn-risk/:customerCode/contacted`, and `DELETE /api/v1/churn-risk/:customerCode/contacted` from an isolated `src/modules/churn-risk/` module.
- Enrich `src/modules/customers/` `CustomerCard.risk` additively while keeping `risk: null` when uncalculated.

**Non-Goals:**

- Cross-module imports between `churn-risk`, `customers`, and `dashboard`.
- Modifying `data/pipeline/churn_model.py`.

## Decisions

### 1. Separate `churn_contacts` Table Linked to `customers` and `users`

- **Decision:** Create `ChurnContact` (`id`, `customerId`, `recordedById`, `contactedAt`, indexed on `(customer_id, contacted_at)` and `(recorded_by_id)`). A customer is considered "contacted in the current cycle" when a `ChurnContact` exists for `customerId` with `contactedAt >= churnRisk.calculatedAt`.
  - `POST /api/v1/churn-risk/:customerCode/contacted` returns the latest active contact if one already exists with `contactedAt >= churnRisk.calculatedAt`, or inserts a new `ChurnContact` at `now()` (`200`).
  - `DELETE /api/v1/churn-risk/:customerCode/contacted` deletes active `ChurnContact` rows (`contactedAt >= churnRisk.calculatedAt`) for that customer so accidental clicks can be undone (`204`), while preserving contacts from earlier weekly cycles in `churn_contacts`.
- **Alternatives considered:**
  - _Columns on `churn_risks`:_ Rejected because `churn_model.py` prunes and upserts `churn_risks` weekly and historical contact records are needed for retention tracking (`PRD §8`).

### 2. Customer-Scoped `lastPurchaseDate` and `revenue12mCents`

- **Decision:** Query only the `customerId`s / `customerCode`s present in the scoped `HIGH`/`MEDIUM` `ChurnRisk` set:
  - `lastPurchaseDate`: latest UTC calendar day (`YYYY-MM-DD`) using the same eligible order sources as `unify_invoiced_orders` in `data/pipeline/churn_features.py`. Use the earliest invoiced item date per historical order and prefer the eligible portal order when an ERP order number overlaps. Portal orders qualify when `SENT_TO_ERP` or `APPROVED` and use `createdAt`. Return `null` without eligible orders. Receivable emission dates only contribute to revenue.
  - `revenue12mCents`: trailing 12-month window `[addDays(subYears(today, 1), 1), today]` in `America/Recife` (`ADR-0007`), summing ERP `receivables` (`>= 2026-10-01`) plus non-`REVERSED` `historical_receivables` (`< 2026-10-01`) whose `titleId` does not exist in `receivables` (`RN-17`).
- **Alternatives considered:**
  - _Scanning full tables before filtering by at-risk customers:_ Rejected; filtering by `customerId IN (...)` / `customerCode IN (...)` uses existing indexes (`receivables.customer_id`, `historical_receivables.customer_code`, `orders.customer_id`) and keeps queries fast.

### 3. Portfolio Scope (`RN-08`, `ADR-0008`)

- **Decision:** Mirror `CustomersService`: `MANAGER` and `FINANCE` get scope `"all"` (resolving unlinked customers to `erpSellerName` or `null`, matching `overdue-customers`), whereas `SELLER` gets `{ sellerId: identity.id }` enforced in the database query. Out-of-scope `:customerCode` mutations answer `404` Problem Details so sellers cannot probe other portfolios.
- The seller's risk list and contact actions include `HIGH` and `MEDIUM` assessments in their own portfolio. Managers and finance see both bands across portfolios. The customer card continues to show any of the three calculated bands subject to its existing access rules.

### List payload

- Each item has `customerId`, `customerCode`, `customerName`, `segment`, nullable `seller` (`id`, `name`), `band`, `probability`, `mainReason`, `calculatedAt`, nullable `lastPurchaseDate`, `revenue12mCents`, and nullable `contact`.
- The response envelope has `items`, `sellers` (`id`, `name`), `segments` (strings), and nullable `calculatedAt`. The date is the latest calculation in the caller's eligible scope before item filters. Contact timestamps and risk calculation timestamps are ISO 8601 instants.

### 4. ADR Evaluation

- **Decision:** No new ADR is required. `ChurnContact` is an additive, feature-local persistence table, and portfolio scoping (`ADR-0008`), integer cents (`ADR-0001`), `America/Recife` calendar dates (`ADR-0007`), and `ChurnRisk` storage (`ADR-0014` / `S2-05`) follow existing ADRs.

## Risks / Trade-offs

- **[Risk] Clock skew if `now()` is earlier than `churnRisk.calculatedAt` in synthetic tests** → **Mitigation:** Ensure `contactedAt` on `POST` uses `max(now(), churnRisk.calculatedAt)` if `now()` is within clock-skew tolerance or inject deterministic clocks in tests so active-cycle matching is deterministic.
- **[Risk] Existing `customers.openapi.test.ts` asserted `risk` was always `type: "null"`** → **Mitigation:** Update `customers.openapi.test.ts` in the Red phase alongside `customers.service.test.ts` to cover `{ band, mainReason, calculatedAt } | null`.

## Migration Plan

1. Add `ChurnContact` to `prisma/schema.prisma` and create additive migration `prisma/migrations/20261206210000_s3_01_churn_contacts/migration.sql`.
2. Deploy migration via `prisma migrate deploy`; rollback is safe by reverting the application code (table is purely additive).

## Risk detail extension

Keep customer identity, credit, overdue receivables and calculated risk in the existing customer-card contract. The companion risk detail endpoint reads a single high- or medium-risk customer with the list's portfolio rule and eligible purchase logic. It returns the newest portal orders first, using their stored status, total and creation date. For sellers, the order summary applies current portfolio and effective authorship from ADR-0015. Managers can see all orders for the authorized customer, including those created by sellers. Finance receives a null order section, preserving the existing order access boundary. Order summaries do not link into authorship-scoped order tracking.
