## Context

`evaluateCredit` and an ERP-only `checkCredit` live in the orders service; `orders.erp-credit.ts` reads the ERP. See proposal.md.

## Goals / Non-Goals

**Goals:** expose the check and match the card's file names.

**Non-Goals:** submission (S2-06).

## Decisions

- The response is the decision itself, reusing the `creditDecision` kinds plus amounts and `unavailable`, not a `canSend` flag: one contract for both repositories.
- An unreadable ERP is a `200` with `unavailable`: it is an answer of the check, and no client can read it as allowed.
- `checkCredit(order, source)`: `order` carries `customerErpId` and `totalCents`; for `cache` it also carries the synchronized `customer` (status, limit, receivables), so the rule needs no extra query.
- Green creates `credit-check.ts` with `checkCredit` and `evaluateCredit`; the service keeps delegating. `orders.router.ts` receives the route; `orders.erp-credit.ts` stays separate.
- The unit tests live in `credit-check.test.ts`. They run the check through the service, which proves that it makes no repository call.
- ADR-0011 is revised in Green/Consolidation: submission is decided by the check run at send time (also exposed read-only by the endpoint, whose answer authorizes nothing later), the function location, and S2-06 still repeating the check on submit.

## Risks / Trade-offs

- ERP retries can make an `erp` check slow. The web shows progress; no new timeout is added.
- A confirmed answer can age. S2-06 must check again when it submits.
