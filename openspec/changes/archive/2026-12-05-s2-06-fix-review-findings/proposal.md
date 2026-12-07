## Why

The review of the S2-06 pull request found two gaps in order submission. A `400` or `401` that follows a timeout clears the dispatch marker, so the next send skips the ERP consultation even though the earlier attempt may have created the order (RN-07). Repeated send requests have no per-user limit, so one user can spend the team's ERP key quota for everyone (RN-15).

## What Changes

- Classify a `400` or `401` as uncertain when an earlier attempt of the same dispatch failed with a network error or timeout. The dispatch marker is kept and the next action is `reconcile`.
- Limit `POST /api/v1/orders/{id}/send` per authenticated user. A request over the limit returns `429` with the `order-send-rate-limited` problem and `Retry-After`, does not contact the ERP and leaves the order unchanged.
- Record that a credit block during submission keeps returning the order to `DRAFT`. The transition to `CREDIT_BLOCKED` and the forwarding to finance belong to the finance approval card, because they change the draft read, list and edit contracts and the web editor.
- Scope: POST outcome classification, the send rate limit, their tests, the OpenAPI contract and the change summary. Out of scope: the `CREDIT_BLOCKED`, `AWAITING_FINANCE` and `APPROVED` flow, the reconciliation listing limits, and the read retry policy.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `orders`: A definitive `400` or `401` after an ambiguous attempt becomes uncertain, and order submission gains a per-user rate limit.

## Impact

- API: `POST /api/v1/orders/{id}/send` documents a new `429` problem response. Existing response shapes are unchanged. `openapi.json` is regenerated.
- Database: no migration.
- Security: the limit protects the shared ERP key quota. It is keyed by the authenticated user ID and logs nothing new.
- Observability: no new logs. The rate-limited response carries standard rate limit headers.
- Documentation: a change summary records the two corrections and the deferred credit block transition.
