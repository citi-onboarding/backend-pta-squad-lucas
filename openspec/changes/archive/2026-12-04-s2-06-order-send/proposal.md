## Why

Sellers and managers need to submit a saved order to the ERP once, verify its outcome and trace the status changes. Current ERP prices and credit must be checked before submission so the actor can review price changes and address refusals.

## What Changes

- Add order submission and an authorized status read with the ERP number, outcome and status history.
- Check the current portfolio, saved items, current ERP prices and current ERP credit before posting. Require explicit confirmation of changed line prices.
- Persist submission progress and serialize it with edits and concurrent attempts. Allow recovery by consulting the ERP when it may already have accepted the order.
- Use the portal order ID as the ERP idempotency key and reference. Record draft creation and later status changes with the actor and time. Treat the accepted ERP amount as final and record any divergence from the reviewed amount on the acceptance event.
- Keep finance approval, order listing for S2-09, historical backfill and background processing outside this change. Automated tests use a simulated ERP. A separate, explicitly marked team ERP probe records observations without turning them into contractual guarantees.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `orders` — Submit, confirm prices, recover, and read the ERP outcome and history.
- `order-state-storage` — Store order status history with the order transition.

## Impact

The orders API adds submission and status operations, validated schemas and generated OpenAPI. Additive PostgreSQL migrations persist history, confirmation and recovery data. Access follows the current customer portfolio and manager role. Operational events use fixed reason codes and sanitized metadata. The change requires a summary and an ADR for the submission and recovery guarantees.
