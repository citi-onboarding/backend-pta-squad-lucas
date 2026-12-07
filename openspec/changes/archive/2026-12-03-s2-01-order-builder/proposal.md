## Why

Sellers currently re-enter the same order across multiple tools. A persistent draft built from synchronized ERP products reduces entry errors and gives the credit and submission work a common order contract.

## What Changes

- Add a seller-scoped API for creating, listing, reading and saving order drafts. Each intentional creation produces an independent draft and retries of a creation recover its original ID.
- Add active-product search by ERP code or description and calculate item prices, subtotals and totals on the server.
- Return available credit from the synchronized data so the web builder can compare it with the order total.
- S2-04 owns credit enforcement. S2-06 owns ERP submission, price confirmation and status history. S2-02 owns customer discovery. The separate portfolio change owns assignment of synchronized customers to sellers.

## Capabilities

### New Capabilities

- `orders`: Create and edit order drafts, find a seller's drafts for one customer, and find active products for order entry.

### Modified Capabilities

## Impact

- Add endpoints under `/api/v1/orders` and `/api/v1/products` to the generated OpenAPI document. S2-04, S2-06 and the web builder consume this contract.
- Use the existing order, item, product, customer and receivable tables. The proposed creation contract uses the existing order primary key for retry safety and requires no migration.
- Enforce seller ownership and portfolio access in the API. Keep existing request IDs and avoid logging draft payloads, credentials and customer details.
