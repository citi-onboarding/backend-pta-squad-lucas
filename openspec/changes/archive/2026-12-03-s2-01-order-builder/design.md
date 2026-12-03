## Context

`Order` already has a UUID-valued primary key, a unique `sendKey`, a seller relation and a closed set of statuses. `OrderItem` already stores prices and subtotals in cents. S2-04 needs a consistent draft total and S2-06 needs the original unit prices for a final ERP comparison.

## Goals / Non-Goals

**Goals:** Give the web builder and later order tasks a typed, authenticated contract. Keep draft retries, edits and the handoff to submission safe under concurrent requests.

**Non-Goals:** The portfolio synchronization change owns populating `Customer.sellerId`. S2-06 owns transmission, price confirmation and status history.

## Decisions

### Draft identity and authorization

The client supplies a UUID `draftId` per explicit creation attempt. The order primary key provides the uniqueness guarantee. Check the requested customer's current portfolio before returning any creation result. Match an existing order by ID, seller and customer. The same authorized attempt returns `200 { id }`, including when the customer became inactive or the order left `DRAFT`. After a uniqueness race, recheck the portfolio and apply the same rules to the winning row. An unrelated collision returns a generic conflict. A key built from the seller/customer pair would prevent intentional independent drafts. A separate key table would add a migration for identity already represented by the order ID.

Authenticate with the existing role guard. Resolve customer access through `Customer.sellerId` and assign `Order.sellerId` from the session. Portfolio loss or an unassigned customer returns the generic `404` before replay or draft status can be disclosed. Apply the active-customer requirement to a new creation. Draft reads and item writes check both the original seller and current portfolio, and they return `409 order-not-editable` for an authorized order outside `DRAFT`. Generate the separate `sendKey` on the server and keep it out of HTTP payloads.

### Draft update and pricing

Use PUT to replace the item set. Keys and quantities are the complete input. The builder merges an addition into the existing quantity before submitting, so repeating a PUT cannot add the quantity twice. A delta endpoint would need operation identity and additional rules for retries.

Serialize writes against the same order row in a database transaction. Recheck its eligible status before persisting items and totals together and retain existing line identity and unit price where the product remains in the draft. For a newly included product use its current synchronized list price. Validate integer values and reject overflow beyond the existing database fields before writing. Each successful full replacement wins in database order. S2-06 should coordinate any transition to `SENDING` on the same order row and use its current committed contents.

Use `getAvailableCreditCents` with the synchronized receivables. Keep negative results and leave credit enforcement to S2-04 and S2-06. Read a draft and its items consistently, including an empty draft.

### Review contract

All routes below use the `/api/v1` prefix and seller authentication. IDs are UUID strings, money uses integer cents, and timestamps use ISO 8601 with a time zone.

| Method and path                            | Request                                 | Success                                                                        |
| ------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------ |
| `POST /orders`                             | `{ draftId, customerId }`               | `201 { id }` on creation, `200 { id }` on replay                               |
| `GET /orders?customerId=<id>&status=DRAFT` | Required customer ID and `DRAFT` status | `200 { orders: DraftSummary[] }`, newest update first with ID as a tie-breaker |
| `GET /orders/:id`                          | Order ID                                | `200 DraftOrder`                                                               |
| `PUT /orders/:id/items`                    | `{ items: [{ productId, quantity }] }`  | `200 DraftOrder`                                                               |
| `GET /products?q=`                         | Trimmed query text                      | `200 { products: CatalogProduct[] }`, up to 20 results ordered by ERP code     |

- `DraftSummary`: `id`, `customerId`, `status: "DRAFT"`, `totalCents`, `updatedAt`.
- `DraftOrder`: summary fields plus `sellerId`, `createdAt`, `customer: { id, erpId, name }`, `availableCreditCents`, and `items: DraftItem[]`.
- `DraftItem`: `id`, `productId`, `product: { erpId, description, unit, active }`, `quantity`, `unitPriceCents`, `subtotalCents`.
- `CatalogProduct`: `id`, `erpId`, `description`, `unit`, `listPriceCents`.

Example draft read after editing the quantity of a product with a saved price of 500 cents:

```json
{
  "id": "10000000-0000-4000-8000-000000000001",
  "customerId": "10000000-0000-4000-8000-000000000002",
  "sellerId": "10000000-0000-4000-8000-000000000003",
  "status": "DRAFT",
  "customer": {
    "id": "10000000-0000-4000-8000-000000000002",
    "erpId": "C0031",
    "name": "Cliente Exemplo"
  },
  "createdAt": "2026-12-01T17:03:00Z",
  "updatedAt": "2026-12-01T17:05:00Z",
  "availableCreditCents": 1200,
  "totalCents": 1500,
  "items": [
    {
      "id": "10000000-0000-4000-8000-000000000004",
      "productId": "10000000-0000-4000-8000-000000000005",
      "product": {
        "erpId": "P0042",
        "description": "Produto Exemplo",
        "unit": "UN",
        "active": true
      },
      "quantity": 3,
      "unitPriceCents": 500,
      "subtotalCents": 1500
    }
  ]
}
```

Errors use the existing RFC 9457 body and status conventions. Domain-specific types use the prefix `urn:distrilux:problem:`.

| HTTP status   | Cases and identifiers                                                                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`         | Existing validation-error type for malformed input, quantity, duplicate lines and item count. `invalid-draft-product` for a missing or inactive product. `draft-amount-out-of-range` for an amount that cannot be stored. |
| `401` / `403` | Missing or invalid session / authenticated session with a different role.                                                                                                                                                 |
| `404`         | Missing or inaccessible customer or draft, using the same generic response.                                                                                                                                               |
| `409`         | `draft-id-conflict`, `customer-not-active`, or `order-not-editable`.                                                                                                                                                      |
| `500`         | Existing safe unexpected-error response.                                                                                                                                                                                  |

S2-09 can extend the draft list route to additional states and filters, and expand the order detail response beyond drafts. Use only the documented paths and status behavior when wiring S2-04 and S2-06.

## Risks / Trade-offs

- The synchronized catalog and charges can change while a draft is open. Keep price snapshots for S2-06 and calculate the available credit again from current ERP data at submission.
- A portfolio without linked records cannot use the seller flow. Use explicit portfolio links in integration fixtures and coordinate the separate backfill and synchronization change before real-data acceptance.
- Parallel edits of one draft can supersede earlier full replacements. Queue web saves and commit each replacement atomically on the backend.

## Migration Plan

The existing schema supports these routes. Deploy the backend contract before enabling the web flow. Record the durable cross-feature contract decisions in an ADR during consolidation.
