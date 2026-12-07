## Why

Weekly churn risk scores (`ChurnRisk`, `S2-05`) are now stored in PostgreSQL, but commercial leadership (`Fernanda`), finance (`Sérgio`), and sellers still have no API to view which customers are at high or medium risk of stopping purchases, why they were flagged, when they last bought, how much 12-month revenue is at stake, whether a seller has already called them this week, or what risk band appears on a customer's card (`F27`, `US-004`, `US-027`, `US-028`).

## What Changes

- Add an additive `ChurnContact` Prisma model (`churn_contacts`) storing customer, recording user, and contact timestamp so seller follow-up calls are persisted per customer.
- Add a new `churn-risk` backend module (`src/modules/churn-risk/`) exposing:
  - `GET /api/v1/churn-risk` (optional `sellerId` and `segment` query filters) returning `HIGH` and `MEDIUM` risk customers ordered by `probability` descending, enriched with seller portfolio (`ADR-0008`), segment, `mainReason`, `calculatedAt` (`RN-20`), `lastPurchaseDate`, 12-month issued-receivable revenue (`RN-17`), and active contact metadata (`contactedAt`, `recordedBy`), scoped to all portfolios for `MANAGER` and `FINANCE` and strictly to the authenticated seller's portfolio for `SELLER` (`RN-08`).
  - `POST /api/v1/churn-risk/:customerCode/contacted` to record that the seller contacted the at-risk customer (idempotent within the current risk-calculation cycle). Sellers can act on high- and medium-risk accounts in their own portfolio.
  - `DELETE /api/v1/churn-risk/:customerCode/contacted` to undo an active contact registration in the current risk-calculation cycle.
- Populate the reserved `risk` field on `GET /api/v1/customers/:id` (`src/modules/customers/`) with `{ band, mainReason, calculatedAt }` from `churn_risks` (`null` when uncalculated), completing `US-004` (`RN-20`).
- Register all Zod request/response schemas and regenerate `openapi.json`.

### In Scope

- Additive `ChurnContact` Prisma model and PostgreSQL migration (`s3_01_churn_contacts`).
- `GET /api/v1/churn-risk`, `POST /api/v1/churn-risk/:customerCode/contacted`, and `DELETE /api/v1/churn-risk/:customerCode/contacted` with `MANAGER`, `FINANCE`, and `SELLER` (`RN-08`) authorization.
- Enriching `GET /api/v1/customers/:id` `risk` payload (`HIGH`, `MEDIUM`, `LOW`, or `null`) and updating `openapi.json`.
- Unit, router, OpenAPI, and PostgreSQL integration tests.

### Out of Scope (Non-Goals)

- Retraining or modifying the Python weekly churn scoring model (`data/pipeline/churn_model.py`, `S2-05`).
- Mobile manager app screens (`S3-03` / `S3-06`).
- Web portal screens (tracked in the companion `s3-01-churn-risk-list` change in `web-pta-squad-lucas`).

## Capabilities

### New Capabilities

- `churn-risk`: Authenticated listing of high- and medium-risk customers ordered by churn probability with seller/segment filters, 12-month revenue, last purchase date, seller follow-up contact registration/undo, and customer-card risk exposure (`RN-08`, `RN-17`, `RN-20`).

### Modified Capabilities

<!-- None -->

## Impact

- **Business:** Enables commercial management and sellers to act proactively on high- and medium-risk accounts, track outreach calls during the week, and inspect churn risk directly on every customer card (`F27`, `US-004`, `US-027`, `US-028`).
- **API:** Adds `GET /api/v1/churn-risk`, `POST /api/v1/churn-risk/:customerCode/contacted`, and `DELETE /api/v1/churn-risk/:customerCode/contacted`, and evolves `CustomerCard.risk` from `null` to `{ band, mainReason, calculatedAt } | null` in `openapi.json`.
- **Database / Migrations:** One additive migration creating `churn_contacts` with foreign keys to `customers(id)` and `users(id)` and supporting indexes; zero destructive changes to existing tables.
- **Security:** Enforces revocable session authentication (`401` Problem Details with `WWW-Authenticate: Bearer`), blocks `ADMIN` (`403`), restricts `SELLER` reads and contact mutations strictly to `customer.seller_id === user.id` (`RN-08`, answering `404` when outside scope), and validates all inputs and outputs with Zod.
- **Observability:** Uses existing structured HTTP logging (`pino-http`) without logging customer payloads, credentials, or personal data.
- **Documentation:** Adds OpenSpec artifacts under `openspec/changes/s3-01-churn-risk-list/` and (at closure) `docs/changes/s3-01-churn-risk-list.md`.

## Risk detail extension

Add `GET /api/v1/churn-risk/:customerId` to supply the latest purchase date and authorized portal order summaries for the prototype customer detail. The web combines this read with the existing customer card. The extension uses existing tables.
