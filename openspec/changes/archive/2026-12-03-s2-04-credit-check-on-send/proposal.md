## Why

The S2-04 card asks whether a draft may be sent, and why not, at the moment of sending and with current ERP data. The rule and the current-ERP check exist in the backend but nothing outside it can ask for them.

## What Changes

- Add `GET /api/v1/orders/{id}/credit-check?source=cache|erp`, with `cache` as the default. `cache` decides from the synchronized copy; `erp` reads the customer and titles from the ERP.
- The answer is the credit decision: allowed, customer not active, insufficient credit with total, available credit and excess, or unavailable.
- Organize the rule as `checkCredit(order, source)` and `evaluateCredit` in `src/modules/orders/credit-check.ts`.
- Draft read and item replacement keep their `creditDecision` field unchanged.

In scope: the read-only check, its access rules and its API description.
Out of scope (non-goals): submitting the order, creating it in the ERP, changing order status or history, price confirmation and finance approval.

## Capabilities

### New Capabilities

### Modified Capabilities

- `orders` — A draft's credit can be checked on request from either data source.

## Impact

- One new API operation and its generated OpenAPI. Existing responses do not change.
- No database migration. The ERP key and raw ERP responses stay on the backend.
- The web change of the same name consumes `source=erp`.
