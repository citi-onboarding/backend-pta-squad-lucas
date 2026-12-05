---
title: ADR-0013
status: proposed
date: 2026-12-04
owners: [João]
tags: [orders, erp, idempotency, reconciliation]
supersedes: null
superseded_by: null
---

# 0013: Retry, classify and reconcile ERP order submissions

## Context

The portal can lose the response after the ERP created an order. ERP OpenAPI
3.3.0 requires `Idempotency-Key`, documents `409` for the same key with a
different payload and describes accepted orders as `RECEBIDO`. The team key
can read a paginated list of all its orders. Same-content replay, key retention,
listing order, immediate visibility and the side effects of `422` remain
unspecified. The ERP can also record prices that differ from preflight.

## Decision

- Use the immutable portal order ID for `Idempotency-Key` and
  `referenciaPortal`. Keep the existing database send key for compatibility.
- Serialize claims with the draft row lock. Confirm current prices and credit,
  then persist a dispatch marker before the ERP POST.
- Post with up to 3 attempts in total, always with the same body and key. Retry
  on 429, 503, network errors and timeouts, waiting the shorter of the ERP's
  `Retry-After` (or a short backoff) and 500 ms. Start an attempt only while the
  submission budget allows a POST. Never follow redirects.
- Classify the final POST outcome:
  - A valid `201` for this order is an acceptance.
  - A `422` is a definitive refusal. The order returns to `DRAFT`, the marker is
    cleared, and the outcome `order-erp-refused` carries `reasons`. Reasons are
    derived only from the `campo` of the error entries, never from `mensagem`,
    which is neither stored nor returned.
  - A `400`, a `401`, a budget exhausted before any attempt, or a persistent
    `429` or `503` with no ambiguous attempt means the order was not created.
    The order ends in `SEND_ERROR` with `order-send-unavailable`, the marker is
    cleared and the next action is `retry-send`.
  - A network error or timeout on any attempt without a later definitive
    answer, a `409`, an invalid or non-matching `2xx`, or any other status is
    uncertain. The order ends in `SEND_ERROR` with `order-send-uncertain` and
    the marker is kept.
- After a possible dispatch (marker present), recover by reading the paginated
  ERP list before any POST. Accept exactly one verified match by reference,
  customer and product quantities, regardless of position. An unavailable,
  incomplete, ambiguous or conflicting result stays uncertain without a POST. A
  complete list without the order clears the marker and continues as a new send
  in the same request: preflight again, then POST with the same key. Without
  budget for the POST the order ends as not created.
- Use the ERP number and total as final on acceptance and preserve the reviewed
  snapshot. When any unit price or the total differs, persist both totals with
  the acceptance history entry. The response exposes ERP minus reviewed,
  including zero when unit changes offset.

## Consequences

### Positive

- Concurrent requests and recovery use the same durable identity. A transient
  ERP failure no longer needs a manual retry.
- An ERP refusal returns the draft for adjustment with structured reasons that
  the web translates, without storing free ERP text.
- An order that provably never reached the ERP can be sent again without a
  second manual step.
- The final amount agrees with the ERP. The history preserves the amounts
  needed to audit a discrepancy.

### Negative

- Duplicate protection now rests on assumptions the ERP does not document
  (see Risks). The listing is the only evidence that an earlier POST failed.
- Retries add up to about one second of waits to the synchronous request and
  consume part of the 18 second ERP budget.
- Bounded listing reads consume ERP quota. A changing or oversized team list
  can require another consultation.
- The rollout applies the backend migrations and deploys the backend before
  the web that consumes the new contract. A `422` no longer yields
  `order-send-uncertain`.

### Risks

- Replay and key retention are unspecified. If the ERP ignores a same-content
  replay, a retry could create a second order. If the key expires, a resend
  after a later empty listing could too. Retries stay inside one budget and
  the listing is consulted before any later POST.
- The listing may not show a new order immediately. A complete list without
  the order may not prove absence. The resend reuses the key, so a conforming
  ERP answers with the existing order or a `409`, which is uncertain.
- The side effects of a `422` are unspecified. Treating it as a refusal assumes
  none. A later `409` or a listing match is handled as uncertain or accepted.
- The names in `erros[].campo` are not an enumerated contract. Unknown names map
  to `other`, which degrades the message and not the safety.

## Alternatives considered

### Keep a single POST and only consult afterwards

This was the first policy. It is safe, but a transient failure or a refusal
left the order stuck. It ignored the card's retry and adjustment requirements.

### Treat every non-2xx answer as uncertain

Simple, but it hid definitive refusals (`422`) and failures that prove nothing
was created (`400`, `401`), and left the actor without a way to fix or resend.

### Show the ERP message to the actor

It would be more specific. The text is free-form, can carry personal data and
is not a contract. Fixed reason codes translated by the web are safer.

## References

- [Order send change](../changes/s2-06-order-send.md)
- [ERP outcomes change](../changes/s2-06-erp-outcomes.md)
- [Design and ERP response contract](../../openspec/changes/archive/2026-12-04-s2-06-order-send/design.md)
- [ADR-0009](0009-draft-order-identity-and-edit-to-send-boundary.md)
- [ADR-0011](0011-authorize-submission-on-completed-erp-credit-check.md)
- [Controlled ERP probe](../changes/evidence/s2-06-order-send/erp-probe.mjs)

### ERP probe status

Real ERP observations await approved test credentials and customer and product
codes. The local integration with a simulated ERP exercised the portal policy.
It verified one POST per order, including one recovered after its response was
lost, and equality of the key and reference with the portal ID.

The probe generates short `teste-` references and limits a run to seven POSTs.
Supply the approved credentials through `ERP_API_KEY` and the approved codes
through `--customer` and `--product`. It previews the plan by default and makes
requests when invoked with `--execute`.

| Case                        | Documented or owner-confirmed behavior                | Real ERP observation |
| --------------------------- | ----------------------------------------------------- | -------------------- |
| Same key and same payload   | Replay behavior and retention window are unspecified. | Pending              |
| Same key and different body | Returns `409`.                                        | Pending              |
| Invalid customer            | `422` is described as invalid parameters.             | Pending              |
| Replay after retention      | Key retention window is unspecified.                  | Pending              |
| Invalid product             | `422` is described as invalid parameters.             | Pending              |
| Quantity zero               | Key consumption, creation and error fields are open.  | Pending              |
| GET immediately after POST  | Team-scoped pagination with unspecified visibility.   | Pending              |

Capture statuses, matching order numbers, structured error field names,
visibility in a complete immediate listing and whether a corrected quantity
succeeds with the same key. Record observations with their environment and time.
