## Why

The archived `s2-06-order-send` change posts to the ERP once and treats every non-2xx answer as uncertain. A review against the S2-06 card found three gaps: the POST has no retries like the ERP reads, an ERP refusal is never translated for the actor, and an uncertain order can only be consulted, never resent or returned to `DRAFT`. This change aligns the send flow with the card and its checklist: "ERP failure: retries without duplicating; if it persists, `SEND_ERROR` with retry" and "ERP refusal: reason in Portuguese and the order returns for adjustment".

## What Changes

- Retry the ERP POST on 429, 503, network errors and timeouts, up to 3 attempts, with the same body and the same `Idempotency-Key` (the portal order ID), inside the existing session budget.
- Classify the final POST outcome into accepted, definitively refused (422), not created (400, 401, or 429/503 without any ambiguous attempt) and uncertain (everything else, including 409).
- A refusal returns the order to `DRAFT` with an `order-erp-refused` outcome carrying structured `reasons` derived only from the ERP's `erros[].campo`. The web translates the codes to Portuguese.
- A not-created outcome becomes `SEND_ERROR` with `order-send-unavailable` and `retry-send`.
- A retry after a possible dispatch still consults the team listing first. A complete listing without the order clears the dispatch marker and continues as a new send in the same request (price and credit checks again, same key).
- The 409 Problem Details, the stored outcome and the OpenAPI contract gain `order-erp-refused` and `reasons`.
- **BREAKING (contract, additive for clients that ignore unknown fields):** a `422` no longer yields `order-send-uncertain`; the web must handle `order-erp-refused`.
- Out of scope: a worker, automatic background resend, finance transitions, storing or returning the ERP's `mensagem` text, schema or migration changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `orders`: POST retries, final outcome classification, translated refusal returning to `DRAFT`, resend after a complete empty consultation, and the published contract.
- `order-state-storage`: the history records the refusal transition with its own reason code.

## Impact

- API: `POST /api/v1/orders/:id/send` and `GET` gain the `order-erp-refused` outcome and `reasons`; the 409 problem schema and `openapi.json` change. The web repository mirrors this contract in its own change.
- Code: `src/shared/erp/erp-orders.ts` (POST adapter returns a classified result), `src/modules/orders/order-send.service.ts` (outcome handling and resend), `orders.schemas.ts`, `orders.openapi.ts`, `orders.router.ts` (problem mapping).
- Database: no migration. The existing dispatch marker, attempt version and outcome storage are reused.
- Security and observability: the ERP body, `mensagem` text and key are never logged, stored or returned; only fixed reason codes and product IDs leave the service.
- Documentation: ADR-0013 (still `Proposed`) is updated with the new policy and risks; a change summary is written at consolidation.
