## Context

The ERP adapter classifies the final POST outcome of a dispatch. It records whether any attempt failed with a network error or timeout, but returns on a `400` or `401` before reading that flag. Every POST to the send route reads ERP products and credit and may post up to 3 times or read up to 100 listing pages. The only request limit is the global one per IP, which is disabled in tests.

## Goals / Non-Goals

**Goals:** Keep the dispatch marker whenever an earlier attempt may have reached the ERP. Bound how often one user can start ERP work through the send route.

**Non-Goals:** Change the credit block outcome, the response schemas of a send, storage, the retry policy or the reconciliation listing.

## Decisions

### Treat a definitive 400 or 401 after an ambiguous attempt as uncertain

Check the ambiguous flag before classifying a `400` or `401` in the adapter. The requests of one dispatch are identical, so a later `400` or `401` usually means the earlier attempt was also refused. The exception is a credential that changed during the retries. In that case the cost of being wrong is a duplicate ERP order, while the cost of being conservative is one listing consultation. A `422` after an ambiguous attempt stays a refusal, as the existing specification defines, because a validation refusal of the same body also covers the earlier attempt.

### Limit sends per authenticated user

Apply an `express-rate-limit` middleware to `POST /:id/send` after the role guard, keyed by the authenticated user ID: 10 requests per minute. Application composition builds it and the orders router receives it as an injected handler, like the role guard. A request over the limit becomes a `429` RFC 9457 problem with type `order-send-rate-limited`, and the middleware sends `Retry-After` and the standard rate limit headers. The limit is per user and not per order, because the quota at risk is the shared ERP key, and one user can spread requests over many orders. Ten per minute allows a seller to send several orders in a row and to retry each one.

The limit is off in the `test` environment, like the global limit, so existing tests are not affected. The integration test enables it with an explicit option.

Rejected: a cooldown stored on the order after `order-send-unavailable` or `order-send-uncertain`. It needs a migration, it does not stop requests spread over many orders, and it changes the next action contract that the web consumes.

### Defer the credit block transition

A credit block keeps returning the order to `DRAFT` with the `order-credit-blocked` outcome. Moving it to `CREDIT_BLOCKED` would require the draft read, list and item save to accept that status, would change the S2-04 rule that a credit check leaves the order in `DRAFT`, and would break the web editor that shows the block on the draft. The finance approval card owns the `CREDIT_BLOCKED`, `AWAITING_FINANCE` and `APPROVED` transitions and the matching web work. RN-03 holds in the meantime: an order above the limit is never sent to the ERP.

## Risks / Trade-offs

- A user who retries an uncertain order many times within a minute receives `429` and has to wait. The web already shows a retry action and can show the wait.
- The limiter keeps its counters in process memory, so with several API instances each one counts separately. The deployment runs one instance, and a shared store can replace the memory store later without a contract change.

## Migration Plan

Deploy with the S2-06 backend rollout. There is no migration. Rolling back the application removes the limit and restores the previous classification.
